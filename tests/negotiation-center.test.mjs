import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

let database, pool, threads, myDeals, cancel
const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8')
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool
  await pool.query(schema)
  await pool.query(await readFile(new URL('../db/patch-deal-cancellation-records-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-deal-read-status-2026-12.sql', import.meta.url), 'utf8'))
  threads = await import('../api/_lib/bookingThreads.js')
  myDeals = await import('../api/_lib/myDeals.js')
  cancel = await import('../api/_lib/dealCancellation.js')
})

after(async () => {
  await database?.close()
  delete global.__tworldPool
})

beforeEach(async () => {
  await pool.query('TRUNCATE users CASCADE')
})

test('offer history stays complete with sender and status even after 60 chat messages', async () => {
  const clientId = randomUUID()
  const talentId = randomUUID()
  const hatId = randomUUID()
  const escrowId = randomUUID()
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role)
     VALUES ($1, 'Client User', 'client1', 'c@t.local', 'hash', 'client'),
            ($2, 'Talent User', 'talent1', 't@t.local', 'hash', 'talent')`,
    [clientId, talentId],
  )
  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, price_type, price_min, price_max, rate_unit, price_negotiable, active)
     VALUES ($1, $2, 'talent1', 'Brand Film', 'Film', 'Video', 'talent', 'range', 20000, 50000, 'day', true, true)`,
    [hatId, talentId],
  )
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, currency, pay_unit)
     VALUES ($1, $2, $3, $4, 20000, 'NGN', 'day')`,
    [escrowId, hatId, clientId, talentId],
  )

  const o1 = await threads.threadAction(clientId, {
    action: 'make_offer', escrow_id: escrowId, amount: 25000, body: 'Initial proposal', expected_offer_id: null, client_token: randomUUID(),
  })
  const o2 = await threads.threadAction(talentId, {
    action: 'make_offer', escrow_id: escrowId, amount: 35000, body: 'Counter proposal', expected_offer_id: o1.id, client_token: randomUUID(),
  })

  for (let i = 0; i < 60; i++) {
    await pool.query(
      `INSERT INTO booking_messages (escrow_id, sender_id, recipient_id, kind, body, client_token)
       VALUES ($1, $2, $3, 'message', $4, $5)`,
      [escrowId, clientId, talentId, `Chat ${i}`, randomUUID()],
    )
  }

  const detail = await threads.getThread(clientId, escrowId)
  assert.equal(detail.messages.length, 50)
  assert.equal(detail.offers.length, 2)
  assert.deepEqual(detail.offers.map((o) => [o.id, o.sender_id, o.amount, o.offer_status]), [
    [o1.id, clientId, 25000, 'superseded'],
    [o2.id, talentId, 35000, 'pending'],
  ])
  assert.equal(detail.thread.pending_offer.id, o2.id)
  assert.equal(detail.thread.pending_offer.sender_id, talentId)
})

test('sealed, cancelled, rejected, and withdrawn deals block negotiation mutations', async () => {
  const clientId = randomUUID()
  const talentId = randomUUID()
  const hatId = randomUUID()
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role)
     VALUES ($1, 'Client User', 'client2', 'c2@t.local', 'hash', 'client'),
            ($2, 'Talent User', 'talent2', 't2@t.local', 'hash', 'talent')`,
    [clientId, talentId],
  )
  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, hiring_duration, price_type, price_min, price_max, rate_unit, price_negotiable, active)
     VALUES ($1, $2, 'client2', 'Product Design Gig', 'Design', 'Design', 'client', '1 month', 'range', 30000, 70000, 'week', true, true)`,
    [hatId, clientId],
  )

  // 1. Accepted (sealed) offer blocks further offers or rejecting/withdrawing
  const created = await myDeals.createApplicationRequest(
    talentId,
    hatId,
    'Ready to start',
    { proposedAmount: 45000, proposalMessage: 'My rate' },
  )
  const pendingId = (await threads.getThread(clientId, created.escrow.id)).thread.pending_offer.id
  await threads.threadAction(clientId, {
    action: 'respond_offer', escrow_id: created.escrow.id, offer_id: pendingId, status: 'accepted',
  })

  await assert.rejects(
    threads.threadAction(talentId, {
      action: 'make_offer', escrow_id: created.escrow.id, amount: 50000, body: '', expected_offer_id: null, client_token: randomUUID(),
    }),
    { status: 409 },
  )
  await assert.rejects(
    threads.threadAction(talentId, {
      action: 'respond_offer', escrow_id: created.escrow.id, offer_id: pendingId, status: 'withdrawn',
    }),
    { status: 409 },
  )
  // Idempotent retry of accepted remains safe
  const retryAccept = await threads.threadAction(clientId, {
    action: 'respond_offer', escrow_id: created.escrow.id, offer_id: pendingId, status: 'accepted',
  })
  assert.equal(retryAccept.alreadyProcessed, true)

  // 2. Cancelled deal clears actionable pending offer and blocks all offer mutations
  const talentHatId = randomUUID()
  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, price_type, price_min, price_max, rate_unit, price_negotiable, active)
     VALUES ($1, $2, 'talent2', 'Motion Graphics', 'Motion', 'Design', 'talent', 'range', 15000, 40000, 'day', true, true)`,
    [talentHatId, talentId],
  )
  const escrowId = randomUUID()
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, currency, pay_unit)
     VALUES ($1, $2, $3, $4, 15000, 'NGN', 'day')`,
    [escrowId, talentHatId, clientId, talentId],
  )
  const openOffer = await threads.threadAction(clientId, {
    action: 'make_offer', escrow_id: escrowId, amount: 22000, body: 'Initial', expected_offer_id: null, client_token: randomUUID(),
  })
  await cancel.cancelUnfundedDeal(clientId, escrowId, 'Schedule changed for the shoot.')

  await assert.rejects(
    threads.threadAction(talentId, {
      action: 'respond_offer', escrow_id: escrowId, offer_id: openOffer.id, status: 'accepted',
    }),
    { status: 409 },
  )
  await assert.rejects(
    threads.threadAction(talentId, {
      action: 'make_offer', escrow_id: escrowId, amount: 25000, body: '', expected_offer_id: null, client_token: randomUUID(),
    }),
    { status: 409 },
  )
  const closedThread = await threads.getThread(clientId, escrowId)
  assert.equal(closedThread.thread.pending_offer, null)
  assert.equal(closedThread.offers.length, 1)

  // 3. Rejected application blocks offer responses & new offers even on pending offer row
  const clientHat2 = randomUUID()
  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, hiring_duration, price_type, price_min, price_max, rate_unit, price_negotiable, active)
     VALUES ($1, $2, 'client2', 'Sound Design Gig', 'Sound', 'Audio', 'client', '1 month', 'range', 25000, 60000, 'week', true, true)`,
    [clientHat2, clientId],
  )
  const app2 = await myDeals.createApplicationRequest(
    talentId, clientHat2, 'Interested', { proposedAmount: 40000, proposalMessage: 'Quote' },
  )
  const appOfferId = (await threads.getThread(clientId, app2.escrow.id)).thread.pending_offer.id
  await myDeals.respondApplicationDeal(clientId, clientHat2, app2.application.id, 'rejected')
  await assert.rejects(
    threads.threadAction(clientId, {
      action: 'respond_offer', escrow_id: app2.escrow.id, offer_id: appOfferId, status: 'accepted',
    }),
    { status: 409 },
  )
})

test('contextual negotiation links and legacy routes are preserved', () => {
  const app = read('src/App.jsx')
  const neg = read('src/pages/Negotiations.jsx')
  const panel = read('src/components/NegotiationPanel.jsx')
  const details = read('src/pages/DealDetails.jsx')

  assert.match(app, /path="\/negotiations"/)
  assert.match(app, /path="\/negotiations\/:escrowId"/)
  assert.match(app, /path="\/messages"[^>]*LegacyInboxRedirect/)
  assert.match(app, /path="\/my-applications"/)
  assert.match(app, /path="\/my-bookings"/)

  assert.match(neg, /View deal/)
  assert.match(neg, /Deal chat/)
  assert.match(neg, /defaultOpen/)
  assert.match(panel, /Proposal received from/)
  assert.match(details, /Open Negotiation Center/)
  assert.match(details, /View negotiation history/)
})
