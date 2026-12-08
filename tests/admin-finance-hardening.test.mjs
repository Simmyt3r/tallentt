import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { testDatabase } from './database.mjs'
import { isWalletCredit, walletSign, walletTypeLabel } from '../shared/walletTransaction.js'
import { commercialStatusForDeal, paymentStatusForDeal, workStatusForDeal } from '../shared/dealWorkStatus.js'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const readSql = async (name) => readFile(new URL(`../db/${name}`, import.meta.url), 'utf8')

let database, pool, financeSummary, financeAudit, adminHandler, signSession
const adminId = randomUUID()
const sponsorId = randomUUID()
const clientId = randomUUID()
const talentId = randomUUID()
const advertiserOwnerId = randomUUID()
const hatId = randomUUID()
const liveHatId = randomUUID()
const compId = randomUUID()
const advertiserId = randomUUID()
const campaignId = randomUUID()
const termsId = randomUUID()

before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool
  process.env.JWT_SECRET = 'admin-finance-hardening-secret-key-32-chars'

  for (const file of [
    'schema.sql',
    'patch-employment-2026-10.sql',
    'live-support.sql',
    'patch-monetization-2026-10.sql',
    'patch-dual-role-billing-2026-10.sql',
    'patch-ad-finance-foundation-2026-11.sql',
    'patch-live-monetization-2026-12.sql',
    'patch-live-stage-competitions-2026-10.sql',
    'patch-stage-physical-2026-12.sql',
    'patch-stage-games-2026-12.sql',
    'patch-stage-sponsored-2026-12.sql',
  ]) {
    await pool.query(await readSql(file))
  }

  for (const [id, username, role, isAdmin] of [
    [adminId, 'fin20_admin', 'client', true],
    [sponsorId, 'fin20_sponsor', 'client', false],
    [clientId, 'fin20_client', 'client', false],
    [talentId, 'fin20_talent', 'talent', false],
    [advertiserOwnerId, 'fin20_adv', 'client', false],
  ]) {
    await pool.query(
      `INSERT INTO users (id, full_name, username, email, password_hash, role, is_admin)
       VALUES ($1, $2, $2, $3, 'hash', $4, $5)`,
      [id, username, `${username}@example.test`, role, isAdmin],
    )
    await pool.query('INSERT INTO wallets (user_id, balance) VALUES ($1, 100000)', [id])
  }

  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_name, hat_title, category, role, rate, price_type, active)
     VALUES ($1, $2, 'fin20_talent', 'Sound', 'Studio Mixing', 'Audio', 'talent', 10000, 'fixed', true),
            ($3, $2, 'fin20_talent', 'Live', 'Live Booking Show', 'Music', 'talent', 20000, 'fixed', true)`,
    [hatId, talentId, liveHatId],
  )

  // 1. Live support 20% fee (1000 gross -> 200 platform fee)
  const streamId = randomUUID()
  await pool.query(
    `INSERT INTO live_streams (id, talent_id, title, category, stream_path, status)
     VALUES ($1, $2, 'Live Session', 'Music', 'test_stream_fin20', 'ended')`,
    [streamId, talentId],
  )
  await pool.query(
    `INSERT INTO live_support_transactions (stream_id, supporter_id, talent_id, gift_id, gross_amount, platform_fee, net_amount, idempotency_key, status)
     VALUES ($1, $2, $3, 'creative-fuel', 1000, 200, 800, $4, 'success')`,
    [streamId, clientId, talentId, randomUUID()],
  )

  // 2. Service charges: 5% standard (500 on 10,000) + 5.5% Live Book (1100 on 20,000) = 1600
  const stdEscrow = randomUUID()
  const liveEscrow = randomUUID()
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, status, work_status, contacts_unlocked, agreed_at, source_stream_id)
     VALUES ($1, $2, $3, $4, 10000, 'secured', 'awaiting_start', true, NOW(), NULL),
            ($5, $6, $3, $4, 20000, 'secured', 'awaiting_start', true, NOW(), $7)`,
    [stdEscrow, hatId, clientId, talentId, liveEscrow, liveHatId, streamId],
  )
  await pool.query(
    `INSERT INTO gig_fee_events (escrow_id, stage, gross_released, fee_amount, rate_bps)
     VALUES ($1, 'sealed', 10000, 500, 500),
            ($2, 'sealed', 20000, 1100, 550)`,
    [stdEscrow, liveEscrow],
  )

  // 3. Billing charges: salary tracking (client 1200 + talent 400), verification (1500), subscription (2500)
  for (const [kind, uid, amt] of [
    ['salary_tracking', clientId, 1200],
    ['salary_tracking_talent', talentId, 400],
    ['business_verification', clientId, 1500],
    ['subscription', talentId, 2500],
  ]) {
    const ref = `fin20:${kind}`
    await pool.query(
      `INSERT INTO billing_charge_events (user_id, kind, source_id, amount, reference, status)
       VALUES ($1, $2, $3, $4, $5, 'charged')`,
      [uid, kind, randomUUID(), amt, ref],
    )
    await pool.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, status, reference)
       VALUES ($1, 'billing_charge', $2, 95000, 'success', $3)`,
      [uid, amt, ref],
    )
  }

  // 4. Campaign advertising: 50,000 deposit (liability - MUST NOT count as income) + 3,000 earned revenue
  await pool.query(
    `INSERT INTO ad_advertisers (id, owner_id, legal_name, status)
     VALUES ($1, $2, 'Acme Studio', 'approved')`,
    [advertiserId, advertiserOwnerId],
  )
  await pool.query(
    `INSERT INTO ad_campaigns (id, advertiser_id, title, state)
     VALUES ($1, $2, 'Autumn Talent Showcase', 'settled')`,
    [campaignId, advertiserId],
  )
  await pool.query(
    `INSERT INTO ad_campaign_terms (id, campaign_id, version, metric, unit_price_naira, budget_cap_naira, approved_by, approved_at, accepted_at)
     VALUES ($1, $2, 1, 'verified_impression', 10, 50000, $3, NOW(), NOW())`,
    [termsId, campaignId, adminId],
  )
  await pool.query(
    `INSERT INTO ad_accounting_entries (campaign_id, account_code, direction, amount_naira, entry_reference, source_type, source_id)
     VALUES ($1, 'advertiser_deposit_liability', 'credit', 50000, 'ad_dep_1', 'funding_receipt', $2),
            ($1, 'advertising_earned_revenue', 'credit', 3000, 'ad_earn_1', 'settlement', $3)`,
    [campaignId, randomUUID(), randomUUID()],
  )

  // 5. Sponsored challenge 20% platform fee (10,000 pool -> 2,000 platform fee) backed by sponsor_fund wallet debit
  await pool.query(
    `INSERT INTO stage_competitions (id, host_id, title, category, stage_type, status)
     VALUES ($1, $2, 'Finals', 'Music', 'live', 'completed')`,
    [compId, talentId],
  )
  const sponsoredId = randomUUID()
  await pool.query(
    `INSERT INTO stage_sponsored_challenges
      (id, competition_id, sponsor_id, challenge_mode, total_pool_naira, platform_share_naira, onlooker_pool_naira, participant_pool_naira,
       split_disclosure, disclosure_hash, participant_split_plan, status, platform_settled)
     VALUES ($1, $2, $3, 'one_v_one', 10000, 2000, 2400, 5600, '{}'::jsonb, 'hash1', '[]'::jsonb, 'settled', true)`,
    [sponsoredId, compId, sponsorId],
  )
  await pool.query(
    `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, status, reference)
     VALUES ($1, 'sponsor_fund', 10000, 90000, 'success', $2)`,
    [sponsorId, `sponsor_fund_${sponsoredId}`],
  )
  await pool.query(
    `INSERT INTO stage_sponsored_ledger (sponsored_id, bucket, recipient_id, amount_naira, status, reference, notes)
     VALUES ($1, 'platform', NULL, 2000, 'accounted', $2, '20% platform fee')`,
    [sponsoredId, `sponsor_plat_${sponsoredId}`],
  )

  ;({ financeSummary, financeAudit } = await import('../api/_lib/financeReporting.js'))
  adminHandler = (await import('../api/admin/index.js')).default
  signSession = (await import('../api/_lib/auth.js')).signSession
})

after(async () => {
  await database?.close()
  delete global.__tworldPool
})

test('every income source reports separately alongside accurate combined totals and excludes deposits', async () => {
  const summary = await financeSummary()
  const byId = Object.fromEntries(summary.income_streams.map((s) => [s.id, s]))

  assert.equal(byId.live_support.inflow, '200')
  assert.equal(byId.deal_fees.inflow, '1600')
  assert.equal(byId.salary_tracking.inflow, '1200')
  assert.equal(byId.salary_tracking_talent.inflow, '400')
  assert.equal(byId.business_verification.inflow, '1500')
  assert.equal(byId.subscription.inflow, '2500')
  assert.equal(byId.advertising.recorded, true)
  assert.equal(byId.advertising.recognition, 'earned')
  assert.equal(byId.advertising.inflow, '3000', 'advertiser 50k deposit liability must never count as earned revenue')
  assert.equal(byId.sponsored_challenges.recorded, true)
  assert.equal(byId.sponsored_challenges.inflow, '2000')

  // Unapproved seal/other categories remain unrecorded rather than fabricated zero
  for (const unapproved of ['collab_fees', 'hire_fees', 'sponsor_fees', 'other_income']) {
    assert.equal(byId[unapproved].recorded, false)
    assert.equal(byId[unapproved].inflow, null)
  }

  // Earned = 200 (live) + 1600 (deals) + 3000 (ads) + 2000 (sponsored) = 6800
  // Pending = 1200 + 400 + 1500 + 2500 = 5600
  // Total = 12400
  assert.equal(summary.income_totals.earned_revenue, '6800')
  assert.equal(summary.income_totals.pending_recognition, '5600')
  assert.equal(summary.income_totals.recorded_fee_charges, '12400')

  // Deal fee breakdown exposes 5% standard vs 5% + 0.5% Live Book separately without breaking deal_commissions
  assert.equal(summary.deal_commissions.net, '1600')
  assert.equal(summary.deal_fee_breakdown.standard_deal_fees.net, '500')
  assert.equal(summary.deal_fee_breakdown.live_book_fees.net, '1100')

  const adAudit = await financeAudit({ stream: 'advertising' })
  assert.equal(adAudit.recorded, true)
  assert.equal(adAudit.transactions.length, 1)
  assert.equal(adAudit.transactions[0].amount_naira, '3000')
  assert.equal(adAudit.transactions[0].campaign_title, 'Autumn Talent Showcase')

  const spAudit = await financeAudit({ stream: 'sponsored_challenges' })
  assert.equal(spAudit.recorded, true)
  assert.equal(spAudit.transactions.length, 1)
  assert.equal(spAudit.transactions[0].amount_naira, '2000')
  assert.equal(spAudit.transactions[0].matching_debits, 1)
})

test('wallet transaction signs and labels match across user Wallet and Admin ledger', () => {
  const expectedCredits = [
    'topup',
    'wallet_transfer_received',
    'billing_refund',
    'escrow_start',
    'escrow_release',
    'refund',
    'live_support_earning',
    'live_prize',
    'sponsor_payout',
  ]
  const expectedDebits = [
    'withdrawal',
    'wallet_transfer_sent',
    'billing_charge',
    'escrow_fund',
    'live_support_sent',
    'live_gift_sent',
    'live_stake',
    'sponsor_fund',
  ]
  for (const type of expectedCredits) {
    assert.equal(isWalletCredit(type), true, `${type} must be credit`)
    assert.equal(walletSign(type), '+', `${type} must use + sign`)
  }
  for (const type of expectedDebits) {
    assert.equal(isWalletCredit(type), false, `${type} must be debit`)
    assert.equal(walletSign(type), '-', `${type} must use - sign`)
  }
  assert.equal(walletTypeLabel('wallet_transfer_sent'), 'Transfer sent')
  assert.equal(walletTypeLabel('wallet_transfer_received'), 'Transfer received')
  assert.equal(walletTypeLabel('sponsor_fund'), 'Challenge sponsorship funded')
  assert.equal(walletTypeLabel('live_support_sent'), 'Live support sent')
  assert.equal(walletTypeLabel('refund', { escrowId: randomUUID() }), 'Booking refund')

  const adminSrc = read('src/pages/Admin.jsx')
  const walletSrc = read('src/pages/Wallet.jsx')
  assert.match(adminSrc, /walletSign\(row\.type\)/, 'Admin WalletSummary must display +/- signs')
  assert.match(adminSrc, /walletTypeLabel\(t\.type/, 'Admin WalletTable must use shared wallet labels')
  assert.match(walletSrc, /walletSign\(t\.type\)/, 'Wallet activity must use shared wallet signs')
})

test('negotiation and funding statuses accurately distinguish negotiating, pending acceptance, checkout lock, sealed, and secured deals', async () => {
  assert.equal(
    commercialStatusForDeal({ status: 'not_funded', price_type: 'range', agreed_at: null, contacts_unlocked: false }),
    'negotiating',
  )
  assert.equal(
    paymentStatusForDeal({ status: 'not_funded', checkout_locked_at: null }),
    'unfunded',
  )
  assert.equal(
    paymentStatusForDeal({ status: 'not_funded', checkout_locked_at: new Date().toISOString() }),
    'checkout_pending',
  )
  assert.equal(
    workStatusForDeal({ status: 'not_funded', work_status: 'awaiting_start' }),
    'awaiting_funding',
  )
  assert.equal(
    commercialStatusForDeal({ status: 'not_funded', price_type: 'fixed', agreed_at: null, contacts_unlocked: true }),
    'sealed',
  )

  // Verify admin dashboard returns negotiation fields on escrows rows
  const req = {
    method: 'GET',
    url: '/api/admin',
    headers: { host: 'localhost', cookie: `cw_session=${signSession({ sub: adminId })}` },
  }
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v },
    end(body) { this.body = JSON.parse(body) },
  }
  await adminHandler(req, res)
  assert.equal(res.statusCode, 200)
  assert.ok(Array.isArray(res.body.lists.escrows))
  assert.ok('price_type' in res.body.lists.escrows[0])
  assert.ok('agreed_at' in res.body.lists.escrows[0])
  assert.ok('pending_offers_count' in res.body.lists.escrows[0])

  // Verify UI components use the corrected status expressions
  assert.match(read('src/pages/Messages.jsx'), /conversationStatusText\(item\)/)
  assert.match(read('src/pages/DealDetails.jsx'), /commercialKey === 'sealed'/)
  assert.match(read('src/components/BookingProgress.jsx'), /Negotiating price/)
  assert.match(read('src/pages/Admin.jsx'), /commercialStatusForDeal\(e\)/)
})
