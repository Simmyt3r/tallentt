import { query } from './db.js'
import { WALLET_CREDIT_TYPES } from '../../shared/walletTransaction.js'

// Full read-only multi-ledger reconciliation across wallets, escrows, peer transfers,
// sponsored challenges, and billing events. Never alters existing balances or records.
export async function reconcileFullLedger() {
  const creditTypes = [...WALLET_CREDIT_TYPES]
  const findings = []

  const [{ rows: walletMismatches }, { rows: escrowIssues }, { rows: duplicateEscrowStart }] = await Promise.all([
    query(
      `WITH journal_net AS (
         SELECT user_id,
                COALESCE(SUM(CASE WHEN type = ANY($1::text[]) THEN amount::bigint ELSE -amount::bigint END), 0)::bigint AS net_amount
         FROM wallet_transactions
         GROUP BY user_id
       )
       SELECT w.user_id, w.balance::bigint AS wallet_balance, COALESCE(j.net_amount, 0)::bigint AS journal_net,
              u.username
       FROM wallets w
       LEFT JOIN journal_net j ON j.user_id = w.user_id
       LEFT JOIN users u ON u.id = w.user_id
       WHERE w.balance < 0 OR w.balance::bigint <> COALESCE(j.net_amount, 0)::bigint
       LIMIT 50`,
      [creditTypes],
    ),
    query(
      `SELECT e.id AS escrow_id, e.amount, e.start_released_amount, e.status,
              COALESCE(SUM(CASE WHEN wt.type = 'escrow_fund' AND wt.status = 'success' THEN wt.amount ELSE 0 END), 0)::bigint AS funded_sum,
              COALESCE(SUM(CASE WHEN wt.type IN ('escrow_start','escrow_release','refund') AND wt.status = 'success' THEN wt.amount ELSE 0 END), 0)::bigint AS settled_sum
       FROM escrows e
       LEFT JOIN wallet_transactions wt ON wt.escrow_id = e.id
       WHERE e.status IN ('secured','released','refunded')
       GROUP BY e.id
       HAVING e.start_released_amount < 0 OR e.start_released_amount > e.amount
          OR COALESCE(SUM(CASE WHEN wt.type = 'escrow_fund' AND wt.status = 'success' THEN wt.amount ELSE 0 END), 0) <> e.amount
          OR COALESCE(SUM(CASE WHEN wt.type IN ('escrow_start','escrow_release','refund') AND wt.status = 'success' THEN wt.amount ELSE 0 END), 0) > e.amount
       LIMIT 50`,
    ),
    query(
      `SELECT escrow_id, type, COUNT(*)::int AS count
       FROM wallet_transactions
       WHERE escrow_id IS NOT NULL AND type IN ('escrow_fund','escrow_start','escrow_release') AND status = 'success'
       GROUP BY escrow_id, type
       HAVING COUNT(*) > 1
       LIMIT 50`,
    ),
  ])

  for (const w of walletMismatches) {
    findings.push({
      domain: 'wallets',
      issue: Number(w.wallet_balance) < 0 ? 'negative_wallet_balance' : 'wallet_balance_mismatch',
      record_id: w.user_id,
      username: w.username || null,
      wallet_balance: Number(w.wallet_balance),
      journal_net: Number(w.journal_net),
      delta: Number(w.wallet_balance) - Number(w.journal_net),
    })
  }

  for (const e of escrowIssues) {
    findings.push({
      domain: 'escrows',
      issue: Number(e.funded_sum) !== Number(e.amount) ? 'escrow_funding_mismatch' : 'escrow_settlement_mismatch',
      record_id: e.escrow_id,
      status: e.status,
      amount: Number(e.amount),
      funded_sum: Number(e.funded_sum),
      settled_sum: Number(e.settled_sum),
    })
  }

  for (const d of duplicateEscrowStart) {
    findings.push({
      domain: 'escrows',
      issue: `duplicate_${d.type}`,
      record_id: d.escrow_id,
      count: d.count,
    })
  }

  const { rows: optTables } = await query(`SELECT
    to_regclass('wallet_transfer_requests') IS NOT NULL AS transfers,
    to_regclass('stage_sponsored_challenges') IS NOT NULL AS sponsored,
    to_regclass('paystack_webhook_events') IS NOT NULL AS webhooks`)

  let transferMismatchCount = 0
  if (optTables[0]?.transfers) {
    const { rows: trRows } = await query(
      `SELECT t.id, t.sender_id, t.recipient_id, t.amount,
              COALESCE(SUM(CASE WHEN wt.type = 'wallet_transfer_sent' AND wt.user_id = t.sender_id THEN wt.amount ELSE 0 END), 0)::bigint AS sent_amt,
              COALESCE(SUM(CASE WHEN wt.type = 'wallet_transfer_received' AND wt.user_id = t.recipient_id THEN wt.amount ELSE 0 END), 0)::bigint AS recv_amt
       FROM wallet_transfer_requests t
       LEFT JOIN wallet_transactions wt ON wt.transfer_id = t.id
       GROUP BY t.id
       HAVING COALESCE(SUM(CASE WHEN wt.type = 'wallet_transfer_sent' AND wt.user_id = t.sender_id THEN wt.amount ELSE 0 END), 0) <> t.amount
           OR COALESCE(SUM(CASE WHEN wt.type = 'wallet_transfer_received' AND wt.user_id = t.recipient_id THEN wt.amount ELSE 0 END), 0) <> t.amount
       LIMIT 50`,
    )
    transferMismatchCount = trRows.length
    for (const tr of trRows) {
      findings.push({
        domain: 'peer_transfers',
        issue: 'peer_transfer_imbalance',
        record_id: tr.id,
        amount: Number(tr.amount),
        sent_amt: Number(tr.sent_amt),
        recv_amt: Number(tr.recv_amt),
      })
    }
  }

  let sponsorMismatchCount = 0
  if (optTables[0]?.sponsored) {
    const { rows: spRows } = await query(
      `SELECT c.id, c.total_pool_naira, c.platform_share_naira, c.onlooker_pool_naira, c.participant_pool_naira
       FROM stage_sponsored_challenges c
       WHERE (c.platform_share_naira + c.onlooker_pool_naira + c.participant_pool_naira) <> c.total_pool_naira
          OR NOT EXISTS (
            SELECT 1 FROM wallet_transactions wt
            WHERE wt.reference = 'sponsor_fund_' || c.id::text
              AND wt.user_id = c.sponsor_id
              AND wt.type = 'sponsor_fund'
              AND wt.amount = c.total_pool_naira
              AND wt.status = 'success'
          )
       LIMIT 50`,
    )
    sponsorMismatchCount = spRows.length
    for (const sp of spRows) {
      findings.push({
        domain: 'sponsored_challenges',
        issue: 'sponsored_pool_or_funding_mismatch',
        record_id: sp.id,
        total_pool_naira: Number(sp.total_pool_naira),
      })
    }
  }

  let webhookMismatchCount = 0
  let unresolvedWebhookCount = 0
  if (optTables[0]?.webhooks) {
    const [{ rows: whRows }, { rows: whStats }] = await Promise.all([
      query(
        `SELECT w.id, w.event_type, w.reference, w.status
         FROM paystack_webhook_events w
         WHERE w.reference IS NOT NULL
           AND w.status = 'processed'
           AND (
             (w.event_type = 'charge.success' AND NOT EXISTS (
               SELECT 1 FROM wallet_transactions wt
               WHERE wt.reference IN (w.reference, 'paystack:' || w.reference)
                 AND wt.type = 'topup' AND wt.status = 'success'
             ))
             OR (w.event_type = 'transfer.success' AND (
               (
                 NOT EXISTS (
                   SELECT 1 FROM wallet_transactions wt
                   WHERE wt.reference = w.reference AND wt.type = 'withdrawal' AND wt.status = 'success'
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM paystack_webhook_events wr
                   WHERE wr.reference = w.reference AND wr.event_type = 'transfer.reversed' AND wr.status = 'processed'
                 )
               )
               OR (
                 EXISTS (
                   SELECT 1 FROM wallet_transactions wt
                   WHERE wt.reference = w.reference || '_refund' AND wt.type = 'refund' AND wt.status = 'success'
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM paystack_webhook_events wr
                   WHERE wr.reference = w.reference AND wr.event_type = 'transfer.reversed' AND wr.status = 'processed'
                 )
               )
             ))
             OR (w.event_type IN ('transfer.failed', 'transfer.reversed') AND (
               NOT EXISTS (
                 SELECT 1 FROM wallet_transactions wt
                 WHERE wt.reference = w.reference AND wt.type = 'withdrawal' AND wt.status = 'failed'
               )
               OR NOT EXISTS (
                 SELECT 1 FROM wallet_transactions wt
                 WHERE wt.reference = w.reference || '_refund' AND wt.type = 'refund' AND wt.status = 'success'
               )
             ))
           )
         LIMIT 50`,
      ),
      query(
        `SELECT COUNT(*)::int AS unresolved
         FROM paystack_webhook_events
         WHERE status IN ('failed', 'rejected')`,
      ),
    ])
    webhookMismatchCount = whRows.length
    unresolvedWebhookCount = Number(whStats[0]?.unresolved || 0)
    for (const wh of whRows) {
      findings.push({
        domain: 'paystack_webhooks',
        issue: 'processed_webhook_ledger_mismatch',
        record_id: wh.id,
        event_type: wh.event_type,
        reference: wh.reference,
      })
    }
  }

  return {
    ok: findings.length === 0,
    total_discrepancies: findings.length,
    checks: {
      wallets: { discrepancies: walletMismatches.length },
      escrows: { discrepancies: escrowIssues.length + duplicateEscrowStart.length },
      peer_transfers: { installed: Boolean(optTables[0]?.transfers), discrepancies: transferMismatchCount },
      sponsored_challenges: { installed: Boolean(optTables[0]?.sponsored), discrepancies: sponsorMismatchCount },
      paystack_webhooks: {
        installed: Boolean(optTables[0]?.webhooks),
        discrepancies: webhookMismatchCount,
        unresolved_failures: unresolvedWebhookCount,
      },
    },
    findings,
    checked_at: new Date().toISOString(),
  }
}

// This is a read-only exception report, not a settlement engine.
// Wallet journal entries are internal evidence, not proof of bank settlement.
export async function financeIntegritySnapshot() {
  const { rows: tables } = await query("SELECT to_regclass('billing_charge_events') AS billing")
  if (!tables[0]?.billing) {
    return {
      recorded: false,
      counts: [],
      sample: [],
      total_exceptions: 0,
      sample_limited: false,
      gateway_settlement: { status: 'unverified', records_checked: false },
      ledger_reconciliation: await reconcileFullLedger(),
      note: 'Billing receipt migration is not installed. No discrepancy count can be established.',
    }
  }

  // Both legs must match user, reference and exact amount. Orphan journals
  // can arise from older receipt changes; never correct them automatically.
  const { rows } = await query(`WITH receipt_checks AS (
    SELECT b.id,b.user_id,b.kind,b.source_id,b.amount,b.reference,b.status,b.created_at,
      (SELECT COUNT(*)::int FROM wallet_transactions wt
       WHERE wt.user_id=b.user_id AND wt.reference=b.reference
         AND wt.type='billing_charge' AND wt.status='success'
         AND wt.amount=b.amount) AS debit_matches,
      (SELECT COUNT(*)::int FROM wallet_transactions wt
       WHERE wt.user_id=b.user_id AND wt.reference='refund:'||b.reference
         AND wt.type='billing_refund' AND wt.status='success'
         AND wt.amount=b.amount) AS refund_matches,
      (SELECT COUNT(*)::int FROM wallet_transactions wt
       WHERE wt.user_id=b.user_id AND wt.reference='refund:'||b.reference
         AND wt.type='billing_refund' AND wt.status='success') AS posted_refunds
    FROM billing_charge_events b
  ), findings AS (
    SELECT 'charge_unverified'::text AS issue,id AS record_id,user_id,kind,
      source_id,amount,reference,status AS receipt_status,created_at AS occurred_at
      FROM receipt_checks WHERE debit_matches<>1
    UNION ALL
    SELECT 'refund_unverified',id,user_id,kind,source_id,amount,reference,status,created_at
      FROM receipt_checks WHERE status='refunded' AND refund_matches<>1
    UNION ALL
    SELECT 'unexpected_refund',id,user_id,kind,source_id,amount,reference,status,created_at
      FROM receipt_checks WHERE status='charged' AND posted_refunds>0
    UNION ALL
    SELECT 'orphan_wallet_charge',wt.id,wt.user_id,'wallet_journal',NULL::uuid,
      wt.amount,wt.reference,NULL::text,wt.created_at
      FROM wallet_transactions wt
      WHERE wt.type='billing_charge' AND wt.status='success'
        AND NOT EXISTS(SELECT 1 FROM billing_charge_events b
          WHERE b.user_id=wt.user_id AND b.reference=wt.reference AND b.amount=wt.amount)
    UNION ALL
    SELECT 'orphan_wallet_refund',wt.id,wt.user_id,'wallet_journal',NULL::uuid,
      wt.amount,wt.reference,NULL::text,wt.created_at
      FROM wallet_transactions wt
      WHERE wt.type='billing_refund' AND wt.status='success'
        AND NOT EXISTS(SELECT 1 FROM billing_charge_events b
          WHERE b.user_id=wt.user_id AND wt.reference='refund:'||b.reference
            AND b.amount=wt.amount)
  )
  SELECT
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('issue',issue,'count',n)
       ORDER BY issue),'[]'::jsonb) FROM
      (SELECT issue,COUNT(*)::int AS n FROM findings GROUP BY issue) totals) AS counts,
    (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY occurred_at DESC,record_id DESC,issue),
        '[]'::jsonb) FROM
      (SELECT f.*,u.username FROM findings f LEFT JOIN users u ON u.id=f.user_id
       ORDER BY f.occurred_at DESC,f.record_id DESC,f.issue LIMIT 25) x) AS sample`)

  const counts = rows[0]?.counts || []
  const total = counts.reduce((sum, entry) => sum + Number(entry.count || 0), 0)
  return {
    recorded: true,
    counts,
    sample: rows[0]?.sample || [],
    total_exceptions: total,
    sample_limited: total > 25,
    gateway_settlement: { status: 'unverified', records_checked: false },
    ledger_reconciliation: await reconcileFullLedger(),
    note: 'Potential inconsistencies only. Entries are not corrected automatically. No external gateway/bank settlements, processor costs or balances have been verified. Categories may refer to the same underlying charge; do not sum them as money.',
  }
}
