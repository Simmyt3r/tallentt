import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

let database, pool, myDeals, threads, checkout, payments, lifecycle, qr, agreement, cancel
let clientId, talentId, adminId, outsiderId, fixedTalentHatId, rangeClientHatId

const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8')
const monetizationPatch = await readFile(new URL('../db/patch-monetization-2026-10.sql', import.meta.url), 'utf8')
const billingPatch = await readFile(new URL('../db/patch-dual-role-billing-2026-10.sql', import.meta.url), 'utf8')
const cancelPatch = await readFile(new URL('../db/patch-deal-cancellation-records-2026-10.sql', import.meta.url), 'utf8')
const dealDetailsSource = await readFile(new URL('../src/pages/DealDetails.jsx', import.meta.url), 'utf8')
const myDealsSource = await readFile(new URL('../src/pages/MyDeals.jsx', import.meta.url), 'utf8')
const statusHelpers = await import('../shared/dealWorkStatus.js')

before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool
  process.env.JWT_SECRET = 'deal-lifecycle-task5-signing-secret-32-chars'
  await pool.query(schema)
  await pool.query(monetizationPatch)
  await pool.query(billingPatch)
  await pool.query(cancelPatch)
  myDeals = await import('../api/_lib/myDeals.js')
  threads = await import('../api/_lib/bookingThreads.js')
  checkout = await import('../api/_lib/bookingCheckout.js')
  payments = await import('../api/_lib/escrowPayments.js')
  lifecycle = (await import('../api/_lib/bookingLifecycle.js')).bookingLifecycle
  qr = await import('../api/_lib/bookingQr.js')
  agreement = await import('../api/_lib/dealAgreement.js')
  cancel = await import('../api/_lib/dealCancellation.js')
})

after(async () => {
  await database?.close()
  delete global.__tworldPool
})

beforeEach(async () => {
  await pool.query(
    'TRUNCATE users, hats, applications, escrows, booking_messages, booking_events, booking_disputes, booking_qr_tokens, wallets, wallet_transactions, gig_fee_events, gig_commission_adjustments, deal_cancellation_records, notifications, admin_audit_logs, deal_read_states CASCADE',
  )
  clientId = randomUUID()
  talentId = randomUUID()
  adminId = randomUUID()
  outsiderId = randomUUID()
  fixedTalentHatId = randomUUID()
  rangeClientHatId = randomUUID()

  for (const [id, username, fullName, role, isAdmin] of [
    [clientId, 'hirer', 'Amaka Client', 'client', false],
    [talentId, 'maker', 'Chidi Talent', 'talent', false],
    [adminId, 'arbiter', 'Admin Reviewer', 'dual', true],
    [outsiderId, 'outsider', 'Outsider User', 'dual', false],
  ]) {
    await pool.query(
      `INSERT INTO users (id, full_name, username, email, phone, password_hash, role, is_admin)
       VALUES ($1, $2, $3, $4, '08011112222', 'test', $5, $6)`,
      [id, fullName, username, `${username}@example.test`, role, isAdmin],
    )
  }

  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, hiring_duration, price_type, rate, price_negotiable, active)
     VALUES
       ($1, $2, 'maker', 'Live Camera Direction', 'Live Camera Direction', 'Video', 'talent', '1 month', 'fixed', 20000, false, true),
       ($3, $4, 'hirer', 'Event Sound Mix', 'Event Sound Mix', 'Audio', 'client', '1 month', 'range', NULL, true, true)`,
    [fixedTalentHatId, talentId, rangeClientHatId, clientId],
  )
  await pool.query(`UPDATE hats SET price_min = 15000, price_max = 40000 WHERE id = $1`, [rangeClientHatId])
  await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 100000), ($2, 0)`, [clientId, talentId])
})

const walletBalance = async (id) => (await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [id])).rows[0]?.balance || 0

test('status helpers and DealDetails/MyDeals clearly separate commercial sealing, payment status, and work completion status', () => {
  assert.equal(statusHelpers.commercialStatusForDeal({ status: 'not_funded', price_type: 'range', agreed_at: null, contacts_unlocked: false }), 'negotiating')
  assert.equal(statusHelpers.commercialStatusForDeal({ status: 'not_funded', price_type: 'fixed', agreed_at: '2026-12-01', contacts_unlocked: false }), 'pending_acceptance')
  assert.equal(statusHelpers.commercialStatusForDeal({ status: 'not_funded', price_type: 'fixed', agreed_at: '2026-12-01', contacts_unlocked: true }), 'sealed')
  assert.equal(statusHelpers.paymentStatusForDeal({ status: 'not_funded' }), 'unfunded')
  assert.equal(statusHelpers.workStatusForDeal({ status: 'not_funded', work_status: 'awaiting_start' }), 'awaiting_funding')

  assert.equal(statusHelpers.commercialStatusForDeal({ status: 'secured', work_status: 'in_progress' }), 'funded_sealed')
  assert.equal(statusHelpers.paymentStatusForDeal({ status: 'secured' }), 'secured')
  assert.equal(statusHelpers.workStatusForDeal({ status: 'secured', work_status: 'in_progress' }), 'in_progress')

  assert.equal(statusHelpers.commercialStatusForDeal({ status: 'released', work_status: 'completed' }), 'settled')
  assert.equal(statusHelpers.paymentStatusForDeal({ status: 'released' }), 'released')
  assert.equal(statusHelpers.workStatusForDeal({ status: 'released', work_status: 'completed' }), 'completed')

  assert.match(dealDetailsSource, /Agreement status/)
  assert.match(dealDetailsSource, /Payment status/)
  assert.match(dealDetailsSource, /Work status/)
  assert.match(dealDetailsSource, /Completed & released \(archived\)/)
  assert.match(myDealsSource, /commercialStatusForDeal/)
  assert.match(myDealsSource, /paymentStatusForDeal/)
})

test('unaccepted applications cannot be funded even if contacts_unlocked is manually toggled', async () => {
  const created = await myDeals.createApplicationRequest(
    talentId,
    rangeClientHatId,
    'Ready for your event',
    { proposedAmount: 25000 },
  )
  const offerId = (await threads.getThread(clientId, created.escrow.id)).thread.pending_offer.id
  await threads.threadAction(clientId, {
    action: 'respond_offer',
    escrow_id: created.escrow.id,
    offer_id: offerId,
    status: 'accepted',
  })
  // Even if contacts_unlocked were forced true before application acceptance, checkout must refuse
  await pool.query('UPDATE escrows SET contacts_unlocked = true WHERE id = $1', [created.escrow.id])
  await assert.rejects(checkout.prepareCheckout(clientId, created.escrow.id, 25000), { status: 409 })
  await assert.rejects(checkout.payBookingWithWallet(clientId, created.escrow.id, 25000), { status: 409 })
  await assert.rejects(
    payments.applyVerifiedPayment({
      escrowId: created.escrow.id,
      reference: 'legacy-unaccepted-ref',
      txn: { reference: 'legacy-unaccepted-ref', status: 'success', currency: 'NGN', amount: 2500000, metadata: { escrow_id: created.escrow.id } },
    }),
    { status: 409 },
  )

  // Accepting the application unlocks funding cleanly
  await myDeals.respondApplicationDeal(clientId, rangeClientHatId, created.application.id, 'accepted')
  const funded = await checkout.payBookingWithWallet(clientId, created.escrow.id, 25000)
  assert.equal(funded.escrow.status, 'secured')
  assert.equal(funded.escrow.work_status, 'awaiting_start')
})

test('full lifecycle: agreement draft -> sealed funding -> 5% fee -> Start QR -> submission -> revision -> approve -> Completion QR -> verified agreement', async () => {
  const escrowId = randomUUID()
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, request_kind, contacts_unlocked, agreed_at)
     VALUES ($1, $2, $3, $4, 20000, 'booking', true, NOW())`,
    [escrowId, fixedTalentHatId, clientId, talentId],
  )

  // Draft agreement before funding has no gate-pass verification token
  const draftAgreement = await agreement.getDealAgreement(clientId, escrowId)
  assert.equal(draftAgreement.documentType, 'draft')
  assert.equal(draftAgreement.verificationToken, null)
  assert.equal(draftAgreement.gatePassEligible, false)
  await assert.rejects(agreement.getDealAgreement(outsiderId, escrowId), { status: 404 })

  // Funding fails on non-client role, wrong amount, or duplicate concurrent calls
  await assert.rejects(checkout.payBookingWithWallet(talentId, escrowId, 20000), { status: 403 })
  await assert.rejects(checkout.payBookingWithWallet(clientId, escrowId, 19000), { status: 409 })
  const fundRace = await Promise.allSettled([
    checkout.payBookingWithWallet(clientId, escrowId, 20000),
    checkout.payBookingWithWallet(clientId, escrowId, 20000),
  ])
  assert.equal(fundRace.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(await walletBalance(clientId), 80000)

  // Single 5% fee booked on sealing (20000 * 5% = 1000)
  const sealedFeeRows = (await pool.query(`SELECT stage, gross_released, fee_amount FROM gig_fee_events WHERE escrow_id = $1`, [escrowId])).rows
  assert.deepEqual(sealedFeeRows, [{ stage: 'sealed', gross_released: 20000, fee_amount: 1000 }])

  // Funded agreement generates verifiable HMAC token for participants only
  const fundedAgreement = await agreement.getDealAgreement(talentId, escrowId)
  assert.equal(fundedAgreement.documentType, 'funded_agreement')
  assert.equal(fundedAgreement.gatePassEligible, true)
  const verified = await agreement.verifyAgreementToken(fundedAgreement.verificationToken)
  assert.equal(verified.verified, true)
  assert.equal(verified.gatePassEligible, true)

  // Delivery blocked before start QR; start QR releases 30% gross (6000) less 5% (300) = 5700
  await assert.rejects(
    lifecycle(talentId, escrowId, 'submit_delivery', { expected_version: 0, note: 'Done early', client_token: randomUUID() }),
    { status: 409 },
  )
  const startQr = await qr.issueBookingQr(clientId, escrowId, 'start')
  await assert.rejects(qr.issueBookingQr(talentId, escrowId, 'start'), { status: 404 })
  const startResult = await qr.redeemBookingQr(talentId, escrowId, startQr.token)
  assert.equal(startResult.grossAmount, 6000)
  assert.equal(startResult.platformFee, 300)
  assert.equal(startResult.amount, 5700)
  assert.equal(await walletBalance(talentId), 5700)

  // Work submission & revision & approval role checks + version guard
  await lifecycle(talentId, escrowId, 'submit_delivery', { expected_version: 1, note: 'First cut delivered.', client_token: randomUUID() })
  await assert.rejects(
    lifecycle(talentId, escrowId, 'approve_delivery', { expected_version: 2, note: 'Self approve', client_token: randomUUID() }),
    { status: 403 },
  )
  await lifecycle(clientId, escrowId, 'request_revision', { expected_version: 2, note: 'Fix audio levels.', client_token: randomUUID() })
  await lifecycle(talentId, escrowId, 'submit_delivery', { expected_version: 3, note: 'Audio levels balanced.', client_token: randomUUID() })
  await lifecycle(clientId, escrowId, 'approve_delivery', { expected_version: 4, note: 'Looks solid.', client_token: randomUUID() })

  // Completion QR settles remaining 70% (14000) less 5% (700) = 13300; no duplicate sealed fee row
  const completionQr = await qr.issueBookingQr(clientId, escrowId, 'completion')
  const completed = await qr.redeemBookingQr(talentId, escrowId, completionQr.token)
  assert.equal(completed.grossAmount, 14000)
  assert.equal(completed.platformFee, 700)
  assert.equal(completed.amount, 13300)
  assert.equal(await walletBalance(talentId), 19000)

  const totalFees = (await pool.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(fee_amount), 0)::int AS total FROM gig_fee_events WHERE escrow_id = $1`, [escrowId])).rows[0]
  assert.deepEqual(totalFees, { n: 1, total: 1000 })

  // Released agreement stays verifiable as historical record, no longer an active gate pass
  const completedAgreement = await agreement.getDealAgreement(clientId, escrowId)
  assert.equal(completedAgreement.documentType, 'funded_agreement')
  assert.equal(completedAgreement.gatePassEligible, false)
})

test('formal pre-funding cancellation cannot be bypassed via respondBookingRequest, and funded disputes reverse unearned commission on refund', async () => {
  const formalCancelId = randomUUID()
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, request_kind, contacts_unlocked, agreed_at)
     VALUES ($1, $2, $3, $4, 20000, 'booking', false, NOW())`,
    [formalCancelId, fixedTalentHatId, clientId, talentId],
  )
  await cancel.cancelUnfundedDeal(clientId, formalCancelId, 'Production rescheduled to next quarter.')
  await assert.rejects(myDeals.respondBookingRequest(talentId, formalCancelId, 'pending'), { status: 409 })
  await assert.rejects(checkout.payBookingWithWallet(clientId, formalCancelId, 20000), { status: 409 })

  const disputeEscrowId = randomUUID()
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, request_kind, contacts_unlocked, agreed_at)
     VALUES ($1, $2, $3, $4, 20000, 'booking', true, NOW())`,
    [disputeEscrowId, fixedTalentHatId, clientId, talentId],
  )
  await checkout.payBookingWithWallet(clientId, disputeEscrowId, 20000)
  const startQr = await qr.issueBookingQr(clientId, disputeEscrowId, 'start')
  await qr.redeemBookingQr(talentId, disputeEscrowId, startQr.token)
  await lifecycle(clientId, disputeEscrowId, 'open_dispute', { expected_version: 1, note: 'Talent unavailable on location.', client_token: randomUUID() })

  // Duplicate dispute or participant resolution rejected
  await assert.rejects(
    lifecycle(talentId, disputeEscrowId, 'open_dispute', { expected_version: 2, note: 'Counter dispute', client_token: randomUUID() }),
    { status: 409 },
  )
  await assert.rejects(
    lifecycle(outsiderId, disputeEscrowId, 'resolve_refund', { expected_version: 2, note: 'Not admin', client_token: randomUUID() }, true),
    { status: 403 },
  )

  await lifecycle(adminId, disputeEscrowId, 'resolve_refund', { expected_version: 2, note: 'Refund remaining 70% to client.', client_token: randomUUID() }, true)
  // Client started with 100000 -> -20000 fund -> +14000 refund = 94000; Talent kept 5700 net; Net fee = 1000 - 700 = 300
  assert.equal(await walletBalance(clientId), 94000)
  assert.equal(await walletBalance(talentId), 5700)
  const adjustment = (await pool.query(`SELECT refunded_gross, commission_reversed FROM gig_commission_adjustments WHERE escrow_id = $1`, [disputeEscrowId])).rows[0]
  assert.deepEqual(adjustment, { refunded_gross: 14000, commission_reversed: 700 })
})
