import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

let database, pool, myDeals, threads, checkout, cancel, migrations
let dualUserId, otherClientId, otherTalentId, unrelatedId
let dualTalentHatId, dualClientHatId, otherTalentHatId, otherClientHatId

const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8')
const patchSql = await readFile(new URL('../db/patch-deal-read-status-2026-12.sql', import.meta.url), 'utf8')
const cancelPatchSql = await readFile(new URL('../db/patch-deal-cancellation-records-2026-10.sql', import.meta.url), 'utf8')

before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool
  await pool.query(schema)
  await pool.query(cancelPatchSql)
  myDeals = await import('../api/_lib/myDeals.js')
  threads = await import('../api/_lib/bookingThreads.js')
  checkout = await import('../api/_lib/bookingCheckout.js')
  cancel = await import('../api/_lib/dealCancellation.js')
  migrations = await import('../api/_lib/adminMigrations.js')
})

after(async () => {
  await database?.close()
  delete global.__tworldPool
})

beforeEach(async () => {
  await pool.query(
    'TRUNCATE users, hats, applications, escrows, booking_messages, wallets, wallet_transactions, notifications, deal_read_states CASCADE',
  )
  dualUserId = randomUUID()
  otherClientId = randomUUID()
  otherTalentId = randomUUID()
  unrelatedId = randomUUID()
  dualTalentHatId = randomUUID()
  dualClientHatId = randomUUID()
  otherTalentHatId = randomUUID()
  otherClientHatId = randomUUID()

  for (const [id, username, fullName, role] of [
    [dualUserId, 'dualuser', 'Ada Dual', 'dual'],
    [otherClientId, 'brandboss', 'Chinedu Client', 'client'],
    [otherTalentId, 'topmaker', 'Bola Talent', 'talent'],
    [unrelatedId, 'outsider', 'Outsider User', 'dual'],
  ]) {
    await pool.query(
      `INSERT INTO users (id, full_name, username, email, phone, password_hash, role)
       VALUES ($1, $2, $3, $4, '08012345678', 'test', $5)`,
      [id, fullName, username, `${username}@example.test`, role],
    )
  }

  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, price_type, rate, price_negotiable, active)
     VALUES
       ($1, $2, 'dualuser', 'Portrait Shoot Lead', 'Portrait Shoot Lead', 'Photography', 'talent', 'fixed', 25000, false, true),
       ($3, $2, 'dualuser', 'Motion Graphics Retainer', 'Motion Graphics Retainer', 'Video', 'client', 'range', NULL, true, true),
       ($4, $5, 'topmaker', 'Sound Mixing Suite', 'Sound Mixing Suite', 'Audio', 'talent', 'range', NULL, true, true),
       ($6, $7, 'brandboss', 'Campaign Producer', 'Campaign Producer', 'Production', 'client', 'fixed', 40000, false, true)`,
    [dualTalentHatId, dualUserId, dualClientHatId, otherTalentHatId, otherTalentId, otherClientHatId, otherClientId],
  )
  await pool.query(
    `UPDATE hats SET price_min = 30000, price_max = 60000 WHERE id IN ($1, $2)`,
    [dualClientHatId, otherTalentHatId],
  )
  await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 500000), ($2, 500000)`, [dualUserId, otherClientId])
})

test('deal-read-status migration is registered cleanly and applies idempotently', async () => {
  assert.equal(migrations.MIGRATION_CATALOG[0].id, 'deal-read-status-2026-12')
  assert.match(patchSql.trim(), /^BEGIN;/i)
  assert.match(patchSql.trim(), /COMMIT;$/i)
  await pool.query(patchSql)
  await pool.query(patchSql)
  const { rows } = await pool.query(`SELECT to_regclass('deal_read_states') AS rel`)
  assert.ok(rows[0]?.rel)
})

test('unified deals inbox merges all user roles, deduplicates promoted applications, and enforces 7 filters + counts', async () => {
  const incomingBookingId = randomUUID()
  const sealedBookingId = randomUUID()
  const cancelledBookingId = randomUUID()
  const negotiatingRangeBookingId = randomUUID()

  // 1. Incoming fixed booking (pending -> unread for dualUser talent, read for otherClient)
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, request_kind, contacts_unlocked, created_at)
     VALUES ($1, $2, $3, $4, 25000, 'booking', false, NOW() - INTERVAL '6 minutes')`,
    [incomingBookingId, dualTalentHatId, otherClientId, dualUserId],
  )
  // 2. Outgoing fixed booking sealed/secured
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, status, request_kind, contacts_unlocked, agreed_at, funded_at, created_at)
     VALUES ($1, $2, $3, $4, 50000, 'secured', 'booking', true, NOW() - INTERVAL '5 minutes', NOW() - INTERVAL '4 minutes', NOW() - INTERVAL '5 minutes')`,
    [sealedBookingId, otherTalentHatId, dualUserId, otherTalentId],
  )
  // 3. Negotiating range booking (unagreed)
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, request_kind, contacts_unlocked, created_at)
     VALUES ($1, $2, $3, $4, 30000, 'booking', false, NOW() - INTERVAL '4 minutes')`,
    [negotiatingRangeBookingId, otherTalentHatId, dualUserId, otherTalentId],
  )
  // 4. Cancelled booking
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, status, request_kind, contacts_unlocked, created_at)
     VALUES ($1, $2, $3, $4, 25000, 'cancelled', 'booking', false, NOW() - INTERVAL '3 minutes')`,
    [cancelledBookingId, dualTalentHatId, otherClientId, dualUserId],
  )
  // 5. Pending fixed application where dualUser is applicant (talent) -> read for applicant
  const fixedApp = await myDeals.createApplicationRequest(dualUserId, otherClientHatId, 'Ready for campaign shoot')
  // 6. Pending range application to dualUser's client Hat -> has provisional escrow (must appear ONCE, not twice!) & unread for owner
  const rangeApp = await myDeals.createApplicationRequest(
    otherTalentId,
    dualClientHatId,
    'Motion portfolio attached in profile',
    { proposedAmount: 45000, proposalMessage: 'Mid-tier package offer' },
  )

  const allPage = await myDeals.getMyDealsPage(dualUserId, { filter: 'all' })
  assert.equal(allPage.items.length, 6)
  assert.equal(allPage.counts.all, 6)
  assert.equal(allPage.counts.booking, 4)
  assert.equal(allPage.counts.application, 2)
  // Range booking + Range application are both unagreed & active -> 2 negotiating
  assert.equal(allPage.counts.negotiating, 2)
  // Sealed booking -> 1
  assert.equal(allPage.counts.sealed, 1)
  // Cancelled booking -> 1
  assert.equal(allPage.counts.cancelled, 1)
  // Unread for dualUser: incomingBooking (pending talent request) + rangeApp (incoming owner application + notification) = 2
  // Outgoing fixedApp created by dualUser must NOT be unread for dualUser!
  assert.equal(allPage.counts.unread, 2)

  // Verify no duplicate application row for rangeApp
  const rangeEntries = allPage.items.filter((item) => item.application_id === rangeApp.application.id)
  assert.equal(rangeEntries.length, 1)
  assert.equal(rangeEntries[0].deal_kind, 'escrow')
  assert.equal(rangeEntries[0].deal_type, 'application')

  // Verify unrelated outsider sees 0 deals
  const outsiderPage = await myDeals.getMyDealsPage(unrelatedId, { filter: 'all' })
  assert.equal(outsiderPage.items.length, 0)
  assert.equal(outsiderPage.counts.all, 0)

  // Verify each individual filter returns matching subsets
  for (const [filterName, expectedCount] of [
    ['booking', 4],
    ['application', 2],
    ['negotiating', 2],
    ['sealed', 1],
    ['unread', 2],
    ['cancelled', 1],
  ]) {
    const res = await myDeals.getMyDealsPage(dualUserId, { filter: filterName })
    assert.equal(res.items.length, expectedCount, `filter=${filterName}`)
  }

  // Server-side search by hat title, peer name, category, and application message
  const byTitle = await myDeals.getMyDealsPage(dualUserId, { filter: 'all', search: 'Motion Graphics' })
  assert.equal(byTitle.items.length, 1)
  assert.equal(byTitle.items[0].application_id, rangeApp.application.id)
  assert.equal(byTitle.counts.application, 1)

  const byMessage = await myDeals.getMyDealsPage(dualUserId, { filter: 'all', search: 'campaign shoot' })
  assert.equal(byMessage.items.length, 1)
  assert.equal(byMessage.items[0].application_id, fixedApp.application.id)

  const byHandle = await myDeals.getMyDealsPage(dualUserId, { filter: 'booking', search: '^brandboss' })
  assert.equal(byHandle.items.length, 2)
})

test('server cursor pagination returns stable non-overlapping pages even on identical timestamps', async () => {
  const sharedTimestamp = new Date('2026-12-01T12:00:00.000Z')
  const createdIds = []
  for (let i = 0; i < 5; i++) {
    const id = randomUUID()
    createdIds.push(id)
    await pool.query(
      `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, request_kind, created_at, messages_updated_at)
       VALUES ($1, $2, $3, $4, 25000, 'booking', $5, $5)`,
      [id, dualTalentHatId, otherClientId, dualUserId, sharedTimestamp],
    )
  }

  const page1 = await myDeals.getMyDealsPage(dualUserId, { filter: 'all', limit: 2 })
  assert.equal(page1.items.length, 2)
  assert.ok(page1.nextCursor)

  const page2 = await myDeals.getMyDealsPage(dualUserId, { filter: 'all', limit: 2, before: page1.nextCursor })
  assert.equal(page2.items.length, 2)
  assert.ok(page2.nextCursor)

  const page3 = await myDeals.getMyDealsPage(dualUserId, { filter: 'all', limit: 2, before: page2.nextCursor })
  assert.equal(page3.items.length, 1)
  assert.equal(page3.nextCursor, null)

  const seen = [...page1.items, ...page2.items, ...page3.items].map((item) => item.deal_id)
  assert.equal(new Set(seen).size, 5)
  for (const id of createdIds) assert.ok(seen.includes(id))
})

test('persistent read status updates on markDealRead, thread open, markAllDealsRead, and flips unread on new counterparty activity', async () => {
  const escrowId = randomUUID()
  await pool.query(
    `INSERT INTO escrows (id, hat_id, client_id, talent_id, amount, request_kind, contacts_unlocked, agreed_at)
     VALUES ($1, $2, $3, $4, 25000, 'booking', false, NOW())`,
    [escrowId, dualTalentHatId, otherClientId, dualUserId],
  )
  await myDeals.writeBookingCreatedNotifications(pool, escrowId)

  // Talent has 1 unread incoming booking; client (initiator) has 0 unread
  assert.equal((await myDeals.getMyDealsPage(dualUserId, { filter: 'unread' })).items.length, 1)
  assert.equal((await myDeals.getMyDealsPage(otherClientId, { filter: 'unread' })).items.length, 0)

  // Opening the thread with markRead: true persistently clears unread status
  await threads.getThread(dualUserId, escrowId, null, null, { markRead: true })
  assert.equal((await myDeals.getMyDealsPage(dualUserId, { filter: 'unread' })).items.length, 0)
  assert.equal((await myDeals.getMyDealsCount(dualUserId)).unreadCount, 0)

  // When counterparty sends a message, deal becomes unread again for dualUser (and stays read for sender)
  await threads.threadAction(otherClientId, {
    action: 'send_message',
    escrow_id: escrowId,
    body: 'Checking availability for Friday afternoon.',
    client_token: randomUUID(),
  })
  assert.equal((await myDeals.getMyDealsPage(dualUserId, { filter: 'unread' })).items.length, 1)
  assert.equal((await myDeals.getMyDealsPage(otherClientId, { filter: 'unread' })).items.length, 0)

  // Explicit markDealRead clears it persistently
  await myDeals.markDealRead(dualUserId, 'escrow', escrowId)
  assert.equal((await myDeals.getMyDealsPage(dualUserId, { filter: 'unread' })).items.length, 0)

  // Standalone application markAllDealsRead test
  const app = await myDeals.createApplicationRequest(otherTalentId, dualClientHatId, 'Available all month')
  assert.equal((await myDeals.getMyDealsPage(dualUserId, { filter: 'unread' })).items.length, 1)
  await myDeals.markAllDealsRead(dualUserId)
  assert.equal((await myDeals.getMyDealsPage(dualUserId, { filter: 'unread' })).items.length, 0)
  assert.equal(app.application.status, 'pending')

  // Unfunded deal cancellation keeps deal out of unread for cancelling actor
  await cancel.cancelUnfundedDeal(otherClientId, escrowId, 'Schedule changed')
  assert.equal((await myDeals.getMyDealsPage(otherClientId, { filter: 'unread' })).items.length, 0)
})
