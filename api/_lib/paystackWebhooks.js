import { createHash } from 'node:crypto'
import { query, getClient } from './db.js'
import {
  verifyPaystackSignedWebhook,
  verifyPaystackTransaction,
  verifyPaystackTransfer,
} from './paystack.js'
import { applyVerifiedTopup, creditWallet } from './wallet.js'
import { applyVerifiedLegacyBookingCharge } from './bookingCheckout.js'
import { notifyWithdrawalFailed, notifyWithdrawalStatusByTransaction } from './notifications.js'

const TRANSFER_EVENTS = new Set(['transfer.success', 'transfer.failed', 'transfer.reversed'])
const RETRYABLE_TRANSFER_STATUSES = new Set(['pending', 'otp', 'queued', 'received'])

function webhookError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function deriveEventKey(eventType, event, data, payloadSha256) {
  const reference = typeof data?.reference === 'string' ? data.reference.trim() : ''
  const paystackEventId = event?.id != null
    ? String(event.id).trim()
    : (data?.id != null && !reference ? String(data.id).trim() : null)
  const eventKey = reference
    ? `${eventType}:ref:${reference}`
    : paystackEventId
      ? `${eventType}:id:${paystackEventId}`
      : `${eventType}:sha:${payloadSha256}`
  return { reference, paystackEventId, eventKey }
}

async function applyTransferWebhook(eventType, data, { verifyTransfer }) {
  const reference = typeof data?.reference === 'string' ? data.reference.trim() : ''
  if (!reference) {
    throw webhookError(400, 'Transfer webhook payload missing reference.')
  }

  const verified = await verifyTransfer(reference)
  if (!verified || verified.reference !== reference) {
    throw webhookError(409, 'Verified transfer reference does not match webhook payload.')
  }
  if ((verified.currency || 'NGN') !== 'NGN') {
    throw webhookError(402, 'Unexpected transfer currency.')
  }

  const providerStatus = String(verified.status || '').toLowerCase()
  if (RETRYABLE_TRANSFER_STATUSES.has(providerStatus)) {
    throw webhookError(503, 'Paystack transfer is still pending confirmation.', { retryable: true })
  }
  if (eventType === 'transfer.success' && providerStatus !== 'success') {
    throw webhookError(409, `Transfer verify status (${providerStatus}) disagrees with transfer.success.`)
  }
  if (eventType === 'transfer.failed' && !['failed', 'abandoned'].includes(providerStatus)) {
    throw webhookError(409, `Transfer verify status (${providerStatus}) disagrees with transfer.failed.`)
  }
  if (eventType === 'transfer.reversed' && providerStatus !== 'reversed') {
    throw webhookError(409, `Transfer verify status (${providerStatus}) disagrees with transfer.reversed.`)
  }

  const client = await getClient()
  let txResult
  let notifySuccess = null
  let notifyFailed = null
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT id, user_id, amount, status, reference
       FROM wallet_transactions
       WHERE reference = $1 AND type = 'withdrawal'
       FOR UPDATE`,
      [reference],
    )
    const withdrawal = rows[0]
    if (!withdrawal) {
      throw webhookError(404, 'No matching withdrawal ledger record for transfer webhook.')
    }

    if (Number.isSafeInteger(verified.amount) && verified.amount !== Number(withdrawal.amount) * 100) {
      throw webhookError(409, 'Verified transfer kobo amount does not match withdrawal amount.')
    }

    const refundRef = `${reference}_refund`
    const { rows: refundRows } = await client.query(
      `SELECT id FROM wallet_transactions WHERE reference = $1 FOR UPDATE`,
      [refundRef],
    )

    if (eventType === 'transfer.success') {
      if (withdrawal.status === 'failed' || refundRows.length > 0) {
        throw webhookError(409, 'Withdrawal was already failed/refunded and cannot be marked successful.')
      }
      if (withdrawal.status === 'success') {
        txResult = { processed: true, alreadyProcessed: true, walletTransactionId: withdrawal.id }
      } else {
        await client.query(
          `UPDATE wallet_transactions SET status = 'success' WHERE id = $1`,
          [withdrawal.id],
        )
        notifySuccess = withdrawal.id
        txResult = { processed: true, alreadyProcessed: false, walletTransactionId: withdrawal.id }
      }
    } else {
      // transfer.failed or transfer.reversed
      if (withdrawal.status === 'failed' && refundRows.length > 0) {
        txResult = { processed: true, alreadyProcessed: true, walletTransactionId: withdrawal.id }
      } else if (withdrawal.status === 'success' && eventType === 'transfer.failed') {
        throw webhookError(409, 'Cannot apply transfer.failed to an already-succeeded withdrawal.')
      } else {
        if (refundRows.length === 0) {
          await client.query(`INSERT INTO wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [withdrawal.user_id])
          await client.query(`SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE`, [withdrawal.user_id])
          await creditWallet(client, {
            userId: withdrawal.user_id,
            amount: Number(withdrawal.amount),
            type: 'refund',
            reference: refundRef,
          })
        }
        await client.query(
          `UPDATE wallet_transactions SET status = 'failed' WHERE id = $1`,
          [withdrawal.id],
        )
        notifyFailed = { userId: withdrawal.user_id, amount: Number(withdrawal.amount) }
        txResult = { processed: true, alreadyProcessed: false, refunded: true, walletTransactionId: withdrawal.id }
      }
    }

    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  if (notifySuccess) {
    await notifyWithdrawalStatusByTransaction({ transactionId: notifySuccess, status: 'success' })
  }
  if (notifyFailed) {
    await notifyWithdrawalFailed(notifyFailed)
  }
  return txResult
}

async function resolveLedgerIds(reference, escrowId) {
  let walletTransactionId = null
  const cleanRef = typeof reference === 'string' ? reference.trim() : ''
  if (cleanRef) {
    const { rows } = await query(
      `SELECT id FROM wallet_transactions WHERE reference = $1 OR reference = $2 ORDER BY created_at DESC LIMIT 1`,
      [cleanRef, `paystack:${cleanRef}`],
    )
    walletTransactionId = rows[0]?.id || null
  }
  return { walletTransactionId, escrowId: escrowId || null }
}

export async function processPaystackWebhook(
  rawBody,
  signatures,
  {
    verifySignedWebhook = verifyPaystackSignedWebhook,
    verifyTransaction = verifyPaystackTransaction,
    verifyTransfer = verifyPaystackTransfer,
  } = {},
) {
  if (!verifySignedWebhook(rawBody, signatures)) {
    return { statusCode: 401, body: { error: 'Invalid signature' } }
  }

  let event
  try {
    event = JSON.parse(rawBody.toString('utf8'))
  } catch {
    return { statusCode: 400, body: { error: 'Invalid payload' } }
  }

  const eventType = typeof event?.event === 'string' ? event.event.trim() : ''
  if (!eventType) {
    return { statusCode: 400, body: { error: 'Invalid event payload' } }
  }

  const data = event?.data && typeof event.data === 'object' && !Array.isArray(event.data) ? event.data : {}
  const payloadSha256 = createHash('sha256').update(rawBody).digest('hex')
  const { reference, paystackEventId, eventKey } = deriveEventKey(eventType, event, data, payloadSha256)

  const { rows: auditMeta } = await query(`SELECT to_regclass('paystack_webhook_events') AS tbl`)
  const hasAuditTable = Boolean(auditMeta[0]?.tbl)
  let auditRow = null

  if (hasAuditTable) {
    const { rows } = await query(
      `INSERT INTO paystack_webhook_events
         (event_key, paystack_event_id, event_type, reference, payload_sha256, status)
       VALUES ($1, $2, $3, $4, $5, 'processing')
       ON CONFLICT (event_key) DO UPDATE
         SET attempts = paystack_webhook_events.attempts + 1,
             last_seen_at = NOW(),
             paystack_event_id = COALESCE(paystack_webhook_events.paystack_event_id, EXCLUDED.paystack_event_id)
       RETURNING id, status, wallet_transaction_id, escrow_id`,
      [eventKey, paystackEventId, eventType, reference || null, payloadSha256],
    )
    auditRow = rows[0]
    if (auditRow.status === 'processed') {
      return { statusCode: 200, body: { received: true, processed: true, duplicate: true } }
    }
    if (auditRow.status === 'rejected') {
      return { statusCode: 200, body: { received: true, processed: false, duplicate: true } }
    }
    if (auditRow.status === 'ignored') {
      return { statusCode: 200, body: { received: true, duplicate: true } }
    }
    if (auditRow.status === 'failed') {
      await query(
        `UPDATE paystack_webhook_events SET status = 'processing' WHERE id = $1`,
        [auditRow.id],
      )
    }
  }

  const finishAudit = async (status, { error = null, walletTransactionId = null, escrowId = null } = {}) => {
    if (!hasAuditTable || !auditRow?.id) return
    await query(
      `UPDATE paystack_webhook_events
       SET status = $2,
           last_error = $3,
           wallet_transaction_id = COALESCE($4, wallet_transaction_id),
           escrow_id = COALESCE($5, escrow_id),
           processed_at = CASE WHEN $2 IN ('processed', 'ignored', 'rejected') THEN NOW() ELSE processed_at END,
           last_seen_at = NOW()
       WHERE id = $1`,
      [auditRow.id, status, error ? String(error).slice(0, 500) : null, walletTransactionId, escrowId],
    ).catch((auditErr) => console.error('Paystack webhook audit update failed:', auditErr))
  }

  try {
    if (eventType === 'charge.success') {
      const escrowId = data.metadata?.escrow_id
      const isWalletTopup = data.metadata?.wallet_topup === true || data.metadata?.wallet_topup === 'true'
      const walletUserId = data.metadata?.user_id

      if (!escrowId && !(isWalletTopup && walletUserId)) {
        console.error('Paystack webhook: charge.success with no escrow_id/wallet metadata, reference:', data.reference)
        await finishAudit('ignored', { error: 'Missing wallet_topup/escrow metadata' })
        return { statusCode: 200, body: { received: true } }
      }

      const txn = await verifyTransaction(data.reference)
      if (isWalletTopup) {
        const applied = await applyVerifiedTopup({ userId: walletUserId, reference: data.reference, txn })
        const ids = await resolveLedgerIds(data.reference, null)
        await finishAudit('processed', ids)
        return {
          statusCode: 200,
          body: { received: true, processed: true, ...(applied?.alreadyProcessed ? { duplicate: true } : {}) },
        }
      }

      const applied = await applyVerifiedLegacyBookingCharge({
        escrowId,
        reference: data.reference,
        txn,
      })
      const ids = await resolveLedgerIds(data.reference, escrowId)
      await finishAudit('processed', ids)
      return {
        statusCode: 200,
        body: { received: true, processed: true, ...(applied?.alreadyProcessed ? { duplicate: true } : {}) },
      }
    }

    if (TRANSFER_EVENTS.has(eventType)) {
      const res = await applyTransferWebhook(eventType, data, { verifyTransfer })
      await finishAudit('processed', { walletTransactionId: res.walletTransactionId || null })
      return {
        statusCode: 200,
        body: { received: true, processed: true, ...(res.alreadyProcessed ? { duplicate: true } : {}) },
      }
    }

    await finishAudit('ignored')
    return { statusCode: 200, body: { received: true } }
  } catch (err) {
    const retry = err?.retryable === true || !Number.isInteger(err?.status) || err.status >= 500
    console.error('Paystack webhook: failed to apply event', {
      eventType,
      reference: data.reference,
      retryable: retry,
    }, err)

    await finishAudit(retry ? 'failed' : 'rejected', { error: err?.message || 'Webhook processing failure' })
    if (retry) {
      return {
        statusCode: 503,
        headers: { 'Retry-After': '60' },
        body: { error: 'Temporary payment-processing failure. Please retry delivery.' },
      }
    }
    return { statusCode: 200, body: { received: true, processed: false } }
  }
}
