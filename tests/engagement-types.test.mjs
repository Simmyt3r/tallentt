import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { testDatabase } from './database.mjs'
import {
  CARD_STATUSES,
  DEFAULT_CARD_STATUS,
  DEFAULT_ENGAGEMENT_TYPE,
  ENGAGEMENT_TYPES,
  emptyEngagementFields,
  getEngagementSpec,
  normalizeEngagementPayload,
  publicEngagementSummary,
} from '../shared/engagementTypes.js'
import { buildPayload, emptyForm, hydrateForm, validateForm } from '../src/lib/hatForm.js'

let database, pool, signSession, hatsHandler, hatHandler

const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8')
const migrationSql = await readFile(new URL('../db/patch-hat-engagement-types-2026-12.sql', import.meta.url), 'utf8')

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
  process.env.JWT_SECRET = 'engagement-types-test-secret-minimum-32bytes'
  await pool.query(schema)
  await pool.query(migrationSql)

  signSession = (await import('../api/_lib/auth.js')).signSession
  hatsHandler = (await import('../api/hats/index.js')).default
  hatHandler = (await import('../api/hats/[id].js')).default
})

after(async () => {
  await database?.close()
  delete global.__tworldPool
})

beforeEach(async () => {
  await pool.query('TRUNCATE users CASCADE')
})

test('spec defines all 11 categories x 2 statuses with compliant copy and zero fee/split/skill leaks', () => {
  assert.equal(DEFAULT_CARD_STATUS, 'Talent')
  assert.equal(DEFAULT_ENGAGEMENT_TYPE, 'Paid Booking')
  assert.equal(CARD_STATUSES.length, 2)
  assert.equal(ENGAGEMENT_TYPES.length, 11)

  const forbiddenCopy = /\bfee\s*%|\bpercentage\b|\bsplit\b|\bcut\b|%|skill|\bdo not share\b/i
  const digits = /\d/

  for (const status of ['Talent', 'Client']) {
    for (const type of ENGAGEMENT_TYPES) {
      const spec = getEngagementSpec(status, type)
      assert.equal(spec.status, status)
      assert.equal(spec.type, type)
      assert.ok(spec.instructiveText.includes('Chombutar'), `${status}/${type} must include Chombutar participation hint`)
      assert.ok(!forbiddenCopy.test(spec.instructiveText), `${status}/${type} instructiveText contains forbidden terms`)
      assert.ok(!digits.test(spec.instructiveText), `${status}/${type} instructiveText contains numbers`)
      assert.ok(!forbiddenCopy.test(spec.chombutarStage.whenComesIn))
      assert.ok(!forbiddenCopy.test(spec.chombutarStage.addedBenefit))
      assert.ok(spec.chombutarStage.steps.length >= 5)
      for (const step of spec.chombutarStage.steps) {
        assert.ok(!forbiddenCopy.test(step), `${status}/${type} step contains forbidden terms: ${step}`)
        assert.ok(!digits.test(step), `${status}/${type} step contains digits: ${step}`)
      }
      assert.ok(spec.fields.length >= 2, `${status}/${type} missing fields`)
      for (const f of spec.fields) {
        assert.ok(!forbiddenCopy.test(f.label), `${status}/${type} field label forbidden: ${f.label}`)
        assert.ok(!forbiddenCopy.test(f.placeholder), `${status}/${type} placeholder forbidden: ${f.placeholder}`)
      }
    }
  }

  const collabTalent = getEngagementSpec('Talent', 'Collaboration')
  const collabClient = getEngagementSpec('Client', 'Collaboration')
  assert.equal(collabTalent.peerOnly, true)
  assert.match(collabTalent.peerNote, /Talent with Talent/)
  assert.equal(collabClient.peerOnly, true)
  assert.match(collabClient.peerNote, /Client with Client/)
})

test('emptyForm defaults to Talent + Paid Booking with blank niche and empty fields', () => {
  const form = emptyForm({ role: 'client', country: 'Nigeria', lga: 'Lagos' })
  assert.equal(form.engagementStatus, 'Talent')
  assert.equal(form.engagementType, 'Paid Booking')
  assert.equal(form.engagementNiche, '')
  const expectedKeys = ['price_per_project', 'price_per_day', 'availability', 'delivery_time', 'whats_included']
  assert.deepEqual(Object.keys(form.engagementFields), expectedKeys)
  for (const key of expectedKeys) assert.equal(form.engagementFields[key], '')

  const payload = buildPayload(
    {
      ...form,
      hatName: 'Sample Hat',
      title: 'Wedding Film',
      category: 'Photography & Videography',
      deliveryMode: 'Remote',
      amount: '50000',
      hiringDuration: '1 month',
    },
    { mode: 'create', role: 'client' },
  )
  assert.equal(payload.engagement_status, 'Talent')
  assert.equal(payload.engagement_type, 'Paid Booking')
  assert.equal(payload.engagement_niche, null)
  assert.deepEqual(payload.engagement_fields, {})
})

test('validateForm enforces niche and engagement field max lengths cleanly', () => {
  const base = emptyForm({ role: 'client', country: 'Nigeria' })
  const errors = validateForm(
    {
      ...base,
      hatName: 'H',
      title: 'T',
      category: 'Film',
      deliveryMode: 'Remote',
      hiringDuration: '1 month',
      amount: '5000',
      engagementNiche: 'n'.repeat(161),
      engagementFields: { ...emptyEngagementFields('Talent', 'Paid Booking'), availability: 'a'.repeat(501) },
    },
    { role: 'client', media: { ready: 0, uploading: 0, failed: 0 } },
  )
  assert.match(errors.engagementNiche, /160/)
  assert.match(errors.engagement_availability, /500/)
})

test('API persists engagement fields, strips stale fields on update, and redacts private fields from non-owners', async () => {
  const ownerId = randomUUID()
  const viewerId = randomUUID()
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role)
     VALUES ($1, 'Client Host', 'clienthost', 'owner@test.local', 'hash', 'client'),
            ($2, 'Viewer User', 'vieweruser', 'viewer@test.local', 'hash', 'talent')`,
    [ownerId, viewerId],
  )

  const createRes = await runHandler(hatsHandler, 'POST', '/api/hats', ownerId, {
    hat_name: 'Brand Sponsor Call',
    hat_title: 'Looking for Campus Event Sponsor',
    category: 'Events & Hospitality',
    delivery_mode: 'Physical',
    lga: 'Yaba',
    country: 'Nigeria',
    currency: 'NGN',
    price_type: 'fixed',
    rate: 250000,
    rate_unit: 'day',
    hat_type: 'Contract',
    hiring_duration: '3 months',
    feed_visible: true,
    engagement_status: 'Client',
    engagement_type: 'Sponsorship',
    engagement_niche: 'Campus Music Festival Production',
    engagement_fields: {
      budget: '250000 NGN',
      exposure_wanted: 'Main stage banner and creator shoutouts',
      duration: 'Weekend festival',
      brand_company: 'ChombuEvents',
      stale_field: 'should_not_persist',
    },
  })
  assert.equal(createRes.status, 201, JSON.stringify(createRes.body))
  const hatId = createRes.body.hat.id
  assert.equal(createRes.body.hat.engagement_status, 'Client')
  assert.equal(createRes.body.hat.engagement_type, 'Sponsorship')
  assert.equal(createRes.body.hat.engagement_niche, 'Campus Music Festival Production')
  assert.equal(createRes.body.hat.engagement_fields.budget, '250000 NGN')
  assert.equal(createRes.body.hat.engagement_fields.stale_field, undefined)

  // Non-owner GET must redact private `budget`
  const viewerRes = await runHandler(hatHandler, 'GET', `/api/hats/${hatId}`, viewerId)
  assert.equal(viewerRes.status, 200)
  assert.equal(viewerRes.body.hat.engagement_fields.budget, undefined)
  assert.equal(viewerRes.body.hat.engagement_fields.exposure_wanted, 'Main stage banner and creator shoutouts')

  // Public detail (?include=owner) includes public summary without private `budget`
  const detailRes = await runHandler(hatHandler, 'GET', `/api/hats/${hatId}?include=owner`, viewerId)
  assert.equal(detailRes.status, 200)
  assert.equal(detailRes.body.engagement.type, 'Sponsorship')
  assert.equal(detailRes.body.engagement.niche, 'Campus Music Festival Production')
  assert.ok(detailRes.body.engagement.fields.some((f) => f.key === 'exposure_wanted'))
  assert.ok(!detailRes.body.engagement.fields.some((f) => f.key === 'budget'))

  // Owner GET keeps private fields for Edit hydration
  const ownerRes = await runHandler(hatHandler, 'GET', `/api/hats/${hatId}`, ownerId)
  assert.equal(ownerRes.status, 200)
  assert.equal(ownerRes.body.hat.engagement_fields.budget, '250000 NGN')
  const hydrated = hydrateForm(ownerRes.body.hat)
  assert.equal(hydrated.engagementStatus, 'Client')
  assert.equal(hydrated.engagementType, 'Sponsorship')
  assert.equal(hydrated.engagementFields.budget, '250000 NGN')

  // Switch category on PUT to Collaboration: old Sponsorship fields drop, new Collaboration fields store
  const updateRes = await runHandler(hatHandler, 'PUT', `/api/hats/${hatId}`, ownerId, {
    engagement_status: 'Client',
    engagement_type: 'Collaboration',
    engagement_niche: 'Joint Festival Hosting',
    engagement_fields: {
      your_niche: 'Event production',
      partner_niche: 'Sound engineering',
      contributions: 'Venue and promotion',
      benefit_sharing: 'Agreed privately after interest',
    },
  })
  assert.equal(updateRes.status, 200)
  assert.equal(updateRes.body.hat.engagement_type, 'Collaboration')
  assert.equal(updateRes.body.hat.engagement_fields.exposure_wanted, undefined)
  assert.equal(updateRes.body.hat.engagement_fields.benefit_sharing, 'Agreed privately after interest')

  // Public summary redacts `benefit_sharing`
  const publicSummary = publicEngagementSummary({
    ...updateRes.body.hat,
    engagement_fields: updateRes.body.hat.engagement_fields,
  })
  assert.equal(publicSummary.peerOnly, true)
  assert.match(publicSummary.peerNote, /Client with Client/)
  assert.ok(!publicSummary.fields.some((f) => f.key === 'benefit_sharing'))
})

test('normalizeEngagementPayload rejects invalid status or engagement type', () => {
  const badStatus = normalizeEngagementPayload({ engagement_status: 'Agency' })
  assert.equal(badStatus.ok, false)
  const badType = normalizeEngagementPayload({ engagement_type: 'Mystery Deal' })
  assert.equal(badType.ok, false)
})
