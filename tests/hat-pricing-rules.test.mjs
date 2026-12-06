import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { testDatabase } from './database.mjs'
import { assertOfferWithinRange, assertNegotiable } from '../api/_lib/bookingRules.js'
import { createAgreementHtml } from '../src/lib/dealAgreementDocument.js'

let database, pool, signSession
let myDeals, agreementLib, threads, hatsHandler, hatHandler, escrowsHandler, userProfileHandler

const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8')
const inboxPatch = await readFile(new URL('../db/patch-deal-read-status-2026-12.sql', import.meta.url), 'utf8')
const cancelPatch = await readFile(new URL('../db/patch-deal-cancellation-records-2026-10.sql', import.meta.url), 'utf8')

function mockReq(method, url, userId, body = undefined, query = {}) {
  const req = Readable.from(body !== undefined ? [Buffer.from(JSON.stringify(body))] : [])
  req.method = method
  req.url = url
  req.query = query
  req.headers = {
    host: 'localhost',
    ...(userId ? { cookie: `cw_session=${signSession({ sub: userId })}` } : {}),
  }
  return req
}

async function runHandler(handler, method, url, userId, body = undefined, query = {}) {
  const req = mockReq(method, url, userId, body, query)
  let raw = ''
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(key, value) { this.headers[key] = value },
    end(chunk) { raw = chunk },
  }
  await handler(req, res)
  return { status: res.statusCode, body: raw ? JSON.parse(raw) : null }
}

before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool
  process.env.JWT_SECRET = 'hat-pricing-rules-test-secret-minimum-32bytes'
  await pool.query(schema)
  await pool.query(inboxPatch)
  await pool.query(cancelPatch)

  signSession = (await import('../api/_lib/auth.js')).signSession
  myDeals = await import('../api/_lib/myDeals.js')
  agreementLib = await import('../api/_lib/dealAgreement.js')
  threads = await import('../api/_lib/bookingThreads.js')
  hatsHandler = (await import('../api/hats/index.js')).default
  hatHandler = (await import('../api/hats/[id].js')).default
  escrowsHandler = (await import('../api/escrows/index.js')).default
  userProfileHandler = (await import('../api/users/[username].js')).default
})

after(async () => {
  await database?.close()
  delete global.__tworldPool
})

beforeEach(async () => {
  await pool.query('TRUNCATE users CASCADE')
})

test('one canonical Hat title per deal in Agreements without unrelated profile Hats or nickname-as-category', async () => {
  const clientId = randomUUID()
  const talentId = randomUUID()
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role)
     VALUES ($1, 'Client Co', 'clientco', 'c@test.local', 'hash', 'dual'),
            ($2, 'Ada Talent', 'adatalent', 't@test.local', 'hash', 'dual')`,
    [clientId, talentId],
  )

  const contractedHatId = randomUUID()
  const otherClientHatId = randomUUID()
  const otherTalentHatId = randomUUID()
  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, price_type, rate, rate_unit, price_negotiable, active, created_at)
     VALUES
       ($1, $2, 'adatalent', 'Wedding Film Production', 'Gold Package', 'Photography & Videography', 'talent', 'fixed', 45000, 'day', false, true, NOW() - INTERVAL '2 days'),
       ($3, $4, 'clientco', 'Unrelated Client Gig', 'Client Side', 'Tech & Digital Services', 'client', 'fixed', 20000, 'day', false, true, NOW()),
       ($5, $2, 'adatalent', 'Unrelated Newer Talent Hat', 'Bonus Skill', 'Music & Audio', 'talent', 'fixed', 15000, 'hr', false, true, NOW())`,
    [contractedHatId, talentId, otherClientHatId, clientId, otherTalentHatId],
  )

  const created = await runHandler(escrowsHandler, 'POST', '/api/escrows', clientId, { hat_id: contractedHatId })
  assert.equal(created.status, 201)
  const dealId = created.body.escrow.id

  const { agreement } = await agreementLib.getDealAgreement(clientId, dealId)
  assert.equal(agreement.hat_title, 'Wedding Film Production')
  assert.equal(agreement.hat_role, 'talent')
  assert.equal(agreement.client_hat_title, undefined)
  assert.equal(agreement.talent_hat_title, undefined)

  const html = createAgreementHtml(agreement, null, '', '')
  assert.match(html, /Wedding Film Production/)
  assert.doesNotMatch(html, /Unrelated Client Gig/)
  assert.doesNotMatch(html, /Unrelated Newer Talent Hat/)
  assert.doesNotMatch(html, /profile context/)
  assert.doesNotMatch(html, /Gold Package/)
})

test('Hat ownership and profile mapping separate Talent vs Client Hats for dual accounts and deal queries', async () => {
  const dualId = randomUUID()
  const talentOnlyId = randomUUID()
  const clientOnlyId = randomUUID()
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role)
     VALUES ($1, 'Dual User', 'dualuser', 'dual@test.local', 'hash', 'dual'),
            ($2, 'Solo Talent', 'solotalent', 'st@test.local', 'hash', 'talent'),
            ($3, 'Solo Client', 'soloclient', 'sc@test.local', 'hash', 'client')`,
    [dualId, talentOnlyId, clientOnlyId],
  )

  // Account-level role restriction on POST /api/hats
  const badTalentPost = await runHandler(hatsHandler, 'POST', '/api/hats', talentOnlyId, {
    hat_title: 'Hiring editor', hat_name: 'Need editor', category: 'Film', role: 'client',
    hiring_duration: '1 month', price_type: 'fixed', rate: 20000, rate_unit: 'day',
  })
  assert.equal(badTalentPost.status, 403)

  const badClientPost = await runHandler(hatsHandler, 'POST', '/api/hats', clientOnlyId, {
    hat_title: 'Offering editing', hat_name: 'Editor', category: 'Film', role: 'talent',
    price_type: 'fixed', rate: 20000, rate_unit: 'day',
    media: [{ url: 'https://example.test/a.jpg', public_id: 'pub_1', type: 'image' }],
  })
  assert.equal(badClientPost.status, 403)

  const dualTalentHatId = randomUUID()
  const dualClientHatId = randomUUID()
  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, price_type, rate, rate_unit, price_negotiable, active)
     VALUES
       ($1, $3, 'dualuser', 'Dual Talent Service', 'Talent Pkg', 'Design', 'talent', 'fixed', 30000, 'day', false, true),
       ($2, $3, 'dualuser', 'Dual Client Opportunity', 'Client Pkg', 'Design', 'client', 'fixed', 50000, 'month', false, true)`,
    [dualTalentHatId, dualClientHatId, dualId],
  )

  const profileRes = await runHandler(userProfileHandler, 'GET', '/api/users/dualuser', null, undefined, { username: 'dualuser' })
  assert.equal(profileRes.status, 200)
  assert.deepEqual(profileRes.body.hats.talent.map((h) => h.id), [dualTalentHatId])
  assert.deepEqual(profileRes.body.hats.client.map((h) => h.id), [dualClientHatId])

  // Booking on Talent Hat: owner is talent (dualuser), applicant is NULL
  const booking = await runHandler(escrowsHandler, 'POST', '/api/escrows', clientOnlyId, { hat_id: dualTalentHatId })
  assert.equal(booking.status, 201)

  // Application on Client Hat: owner is client (dualuser), applicant is talentOnlyId
  const applied = await myDeals.createApplicationRequest(talentOnlyId, dualClientHatId, 'Ready to work')
  assert.equal(applied.application.status, 'pending')

  const dualDeals = await myDeals.getMyDealsPage(dualId, { filter: 'all' })
  const bookingRow = dualDeals.items.find((row) => row.deal_type === 'booking')
  const appRow = dualDeals.items.find((row) => row.deal_type === 'application')

  assert.equal(bookingRow.owner_id, dualId)
  assert.equal(bookingRow.owner_username, 'dualuser')
  assert.equal(bookingRow.applicant_id, null)
  assert.equal(bookingRow.my_side, 'talent')

  assert.equal(appRow.owner_id, dualId)
  assert.equal(appRow.applicant_id, talentOnlyId)
  assert.equal(appRow.applicant_username, 'solotalent')
  assert.equal(appRow.my_side, 'client')

  // Verify notification recipients & Hat titles for booking & application
  const talentBookingNotice = (await pool.query(
    `SELECT * FROM notifications WHERE user_id = $1 AND type = 'booking_requested'`, [dualId],
  )).rows[0]
  assert.match(talentBookingNotice.body, /Dual Talent Service/)
  assert.equal(talentBookingNotice.link_url, `/deals/${booking.body.escrow.id}?role=talent`)

  const clientAppNotice = (await pool.query(
    `SELECT * FROM notifications WHERE user_id = $1 AND type = 'application_received'`, [dualId],
  )).rows[0]
  assert.match(clientAppNotice.body, /Dual Client Opportunity/)
})

test('Fixed vs Range enforcement across booking, applications, offers, and Hat edits', async () => {
  const clientId = randomUUID()
  const talentId = randomUUID()
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role)
     VALUES ($1, 'Biz Client', 'bizclient', 'bc@test.local', 'hash', 'client'),
            ($2, 'Art Talent', 'arttalent', 'at@test.local', 'hash', 'talent')`,
    [clientId, talentId],
  )

  const fixedTalentHat = randomUUID()
  const rangeTalentHat = randomUUID()
  const fixedClientHat = randomUUID()
  const rangeClientHat = randomUUID()
  await pool.query(
    `INSERT INTO hats (id, user_id, username, hat_title, hat_name, category, role, price_type, rate, price_min, price_max, rate_unit, price_negotiable, active)
     VALUES
       ($1, $5, 'arttalent', 'Fixed Portrait', 'Portrait', 'Art', 'talent', 'fixed', 20000, NULL, NULL, 'day', false, true),
       ($2, $5, 'arttalent', 'Range Portrait', 'Portrait R', 'Art', 'talent', 'range', NULL, 20000, 40000, 'day', true, true),
       ($3, $6, 'bizclient', 'Fixed Logo Gig', 'Logo', 'Design', 'client', 'fixed', 30000, NULL, NULL, 'day', false, true),
       ($4, $6, 'bizclient', 'Range Logo Gig', 'Logo R', 'Design', 'client', 'range', NULL, 25000, 50000, 'day', true, true)`,
    [fixedTalentHat, rangeTalentHat, fixedClientHat, rangeClientHat, talentId, clientId],
  )

  // 1. Booking a Fixed Hat rejects proposed_amount and locks agreed_at immediately
  const badFixedBook = await runHandler(escrowsHandler, 'POST', '/api/escrows', clientId, {
    hat_id: fixedTalentHat,
    proposed_amount: 15000,
  })
  assert.equal(badFixedBook.status, 409)

  const fixedBook = await runHandler(escrowsHandler, 'POST', '/api/escrows', clientId, { hat_id: fixedTalentHat })
  assert.equal(fixedBook.status, 201)
  assert.equal(fixedBook.body.escrow.amount, 20000)
  assert.ok(fixedBook.body.escrow.agreed_at)
  await assert.rejects(
    threads.threadAction(clientId, {
      action: 'make_offer',
      escrow_id: fixedBook.body.escrow.id,
      body: '',
      amount: 18000,
      expected_offer_id: null,
      client_token: randomUUID(),
    }),
    { status: 409 },
  )

  // 2. Booking a Range Hat rejects out-of-range proposals and starts unagreed
  const lowBook = await runHandler(escrowsHandler, 'POST', '/api/escrows', clientId, {
    hat_id: rangeTalentHat,
    proposed_amount: 15000,
  })
  assert.equal(lowBook.status, 409)

  const rangeBook = await runHandler(escrowsHandler, 'POST', '/api/escrows', clientId, {
    hat_id: rangeTalentHat,
    proposed_amount: 32000,
  })
  assert.equal(rangeBook.status, 201)
  assert.equal(rangeBook.body.escrow.agreed_at, null)

  const clientInbox = await myDeals.getMyDealsPage(clientId, { filter: 'negotiating' })
  const negBookingRow = clientInbox.items.find((i) => i.id === rangeBook.body.escrow.id)
  assert.equal(negBookingRow.agreed_amount, null)
  assert.equal(negBookingRow.pending_offer_amount, 32000)

  // 3. Applying to a Fixed Client Hat rejects proposed_amount
  const badFixedApply = await runHandler(hatHandler, 'PATCH', `/api/hats/${fixedClientHat}`, talentId, {
    action: 'apply',
    message: 'Hi',
    proposed_amount: 25000,
  }, { id: fixedClientHat })
  assert.equal(badFixedApply.status, 409)

  // 4. Applying to a Range Client Hat enforces bounds
  const highApply = await runHandler(hatHandler, 'PATCH', `/api/hats/${rangeClientHat}`, talentId, {
    action: 'apply',
    message: 'Hi',
    proposed_amount: 90000,
  }, { id: rangeClientHat })
  assert.equal(highApply.status, 409)

  // 5. PUT /api/hats/:id normalizes price_negotiable on fixed Hat
  const editFixed = await runHandler(hatHandler, 'PUT', `/api/hats/${fixedTalentHat}`, talentId, {
    price_negotiable: true,
  }, { id: fixedTalentHat })
  assert.equal(editFixed.status, 200)
  assert.equal(editFixed.body.hat.price_type, 'fixed')
  assert.equal(editFixed.body.hat.price_negotiable, false)

  // 6. assertOfferWithinRange safely handles open-ended null bounds
  assert.equal(assertOfferWithinRange({ price_type: 'range', price_min: 10000, price_max: null }, 50000), 50000)
  assert.throws(() => assertOfferWithinRange({ price_type: 'range', price_min: 10000, price_max: null }, 5000), { status: 409 })
  assert.throws(() => assertNegotiable({ status: 'not_funded', price_type: 'fixed', price_negotiable: false }), { status: 409 })
})
