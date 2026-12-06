import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

let database, pool, myDeals, threads
let ownerId, applicantId, outsiderId, fixedClientHatId, rangeClientHatId, talentHatId

const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8')
const dealDetailsSource = await readFile(new URL('../src/pages/DealDetails.jsx', import.meta.url), 'utf8')
const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8')

before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool
  await pool.query(schema)
  myDeals = await import('../api/_lib/myDeals.js')
  threads = await import('../api/_lib/bookingThreads.js')
})

after(async () => {
  await database?.close()
  delete global.__tworldPool
})

beforeEach(async () => {
  await pool.query(
    'TRUNCATE users, hats, applications, escrows, booking_messages, notifications, deal_read_states CASCADE',
  )
  ownerId = randomUUID()
  applicantId = randomUUID()
  outsiderId = randomUUID()
  fixedClientHatId = randomUUID()
  rangeClientHatId = randomUUID()
  talentHatId = randomUUID()

  for (const [id, username, fullName, role] of [
    [ownerId, 'hirer', 'Hirer Co', 'client'],
    [applicantId, 'creator', 'Tunde Maker', 'talent'],
    [outsiderId, 'stranger', 'Outsider', 'dual'],
  ]) {
    await pool.query(
      `INSERT INTO users (id, full_name, username, email, phone, password_hash, role)
       VALUES ($1, $2, $3, $4, '08011112222', 'test', $5)`,
      [id, fullName, username, `${username}@example.test`, role],
    )
  }

  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, price_type, rate, price_negotiable, active)
     VALUES
       ($1, $2, 'hirer', 'Festival Stage Rigging', 'Festival Stage Rigging', 'Events', 'client', 'fixed', 75000, false, true),
       ($3, $2, 'hirer', 'Sound Director Needed', 'Sound Director Needed', 'Audio', 'client', 'range', NULL, true, true),
       ($4, $5, 'creator', 'Live Mixing Engineer', 'Live Mixing Engineer', 'Audio', 'talent', 'fixed', 50000, false, true)`,
    [fixedClientHatId, ownerId, rangeClientHatId, talentHatId, applicantId],
  )
  await pool.query(`UPDATE hats SET price_min = 40000, price_max = 90000 WHERE id = $1`, [rangeClientHatId])
})

test('DealDetails route and component provide separate Booking and Application views, preserve filter, and render 3 tabs', () => {
  assert.match(appSource, /path="\/deals\/application\/:dealId"/)
  assert.match(dealDetailsSource, /DETAIL_TABS = \[\s*\['overview', 'Overview'\],\s*\['agreement', 'Agreement'\],\s*\['history', 'Chat History'\],\s*\]/)
  assert.match(dealDetailsSource, /for \(const key of \['role', 'tab', 'filter', 'q'\]\)/)
  assert.match(dealDetailsSource, /aria-label="Application overview"/)
  assert.match(dealDetailsSource, /aria-label="Respond to booking request"/)
  assert.match(dealDetailsSource, /Accept application/)
  assert.match(dealDetailsSource, /Reject application/)
  assert.match(dealDetailsSource, /Withdraw application/)
  assert.match(dealDetailsSource, /Accept booking/)
  assert.match(dealDetailsSource, /Decline booking/)
})

test('getApplicationDealDetail loads standalone application safely, blocks outsiders, hides contacts, and marks read persistently', async () => {
  const { application } = await myDeals.createApplicationRequest(applicantId, fixedClientHatId, 'Rigging crew available all weekend.')

  // Starts unread for Hat owner
  assert.equal((await myDeals.getMyDealsPage(ownerId, { filter: 'unread' })).items.length, 1)
  await assert.rejects(myDeals.getApplicationDealDetail(outsiderId, application.id), { status: 404 })

  const ownerView = await myDeals.getApplicationDealDetail(ownerId, application.id, { markRead: true })
  assert.equal(ownerView.thread.deal_kind, 'application')
  assert.equal(ownerView.thread.deal_type, 'application')
  assert.equal(ownerView.thread.application_id, application.id)
  assert.equal(ownerView.thread.application_message, 'Rigging crew available all weekend.')
  assert.equal(ownerView.thread.hat_title, 'Festival Stage Rigging')
  assert.equal(ownerView.thread.amount, 75000)
  assert.equal(ownerView.thread.is_client, true)
  assert.equal(ownerView.thread.contacts_unlocked, false)
  assert.equal(ownerView.thread.peer.email, null)
  assert.equal(ownerView.thread.peer.phone, null)

  // Persistent read state cleared for owner
  assert.equal((await myDeals.getMyDealsPage(ownerId, { filter: 'unread' })).items.length, 0)

  // Accepting promotes to escrow and getApplicationDealDetail resolves to linked escrowId
  const accepted = await myDeals.respondApplicationDeal(ownerId, fixedClientHatId, application.id, 'accepted')
  const redirected = await myDeals.getApplicationDealDetail(applicantId, application.id, { markRead: true })
  assert.equal(redirected.escrowId, accepted.escrow.id)

  const threadRes = await threads.getThread(applicantId, accepted.escrow.id, null, null, { markRead: true })
  assert.equal(threadRes.thread.deal_type, 'application')
  assert.equal(threadRes.thread.application_status, 'accepted')
  assert.equal(threadRes.thread.application_message, 'Rigging crew available all weekend.')
  assert.equal(threadRes.thread.contacts_unlocked, true)
})

test('getThread distinguishes booking deals cleanly from application deals', async () => {
  const bookingId = randomUUID()
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, request_kind, contacts_unlocked, agreed_at)
     VALUES ($1, $2, $3, $4, 50000, 'booking', false, NOW())`,
    [bookingId, talentHatId, ownerId, applicantId],
  )
  const detail = await threads.getThread(applicantId, bookingId)
  assert.equal(detail.thread.deal_type, 'booking')
  assert.equal(detail.thread.application_id, null)
  assert.equal(detail.thread.hat_title, 'Live Mixing Engineer')
  assert.equal(detail.thread.is_client, false)
})
