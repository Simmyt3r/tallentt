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
import {
  allowedRateUnitsForMode,
  buildPayload,
  buildPreview,
  emptyForm,
  hydrateForm,
  inactiveScheduleNote,
  pricingSyncForNiche,
  roleCopy,
  syncRateUnitForMode,
  validateForm,
} from '../src/lib/hatForm.js'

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
      if (status === 'Talent' && type === 'Paid Booking') {
        assert.equal(spec.fields.length, 0, 'Paid Booking Talent removes duplicate Price per Project / Price per Day fields')
      } else {
        assert.ok(spec.fields.length >= 2, `${status}/${type} missing fields`)
      }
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

test('emptyForm syncs default engagementStatus with account role and keeps inputs blank', () => {
  const talentForm = emptyForm({ role: 'talent', country: 'Nigeria', lga: 'Lagos' })
  assert.equal(talentForm.engagementStatus, 'Talent')
  assert.equal(talentForm.engagementType, 'Paid Booking')
  assert.equal(talentForm.engagementNiche, '')
  const expectedTalentKeys = []
  assert.deepEqual(Object.keys(talentForm.engagementFields), expectedTalentKeys)

  const clientForm = emptyForm({ role: 'client', country: 'Nigeria', lga: 'Lagos' })
  assert.equal(clientForm.engagementStatus, 'Client')
  assert.equal(clientForm.engagementType, 'Paid Booking')
  assert.equal(clientForm.engagementNiche, '')
  const expectedClientKeys = ['budget', 'job_description', 'deadline', 'location_remote']
  assert.deepEqual(Object.keys(clientForm.engagementFields), expectedClientKeys)
  for (const key of expectedClientKeys) assert.equal(clientForm.engagementFields[key], '')

  const payload = buildPayload(
    {
      ...clientForm,
      hatName: 'Sample Hat',
      title: 'Wedding Film',
      category: 'Photography & Videography',
      deliveryMode: 'Remote',
      amount: '50000',
      hiringDuration: '1 month',
    },
    { mode: 'create', role: 'client' },
  )
  assert.equal(payload.engagement_status, 'Client')
  assert.equal(payload.engagement_type, 'Paid Booking')
  assert.equal(payload.engagement_niche, null)
  assert.deepEqual(payload.engagement_fields, {})
})

test('validateForm enforces niche and engagement field max lengths cleanly', () => {
  const base = emptyForm({ role: 'talent', country: 'Nigeria' })
  const errors = validateForm(
    {
      ...base,
      hatName: 'H',
      title: 'T',
      category: 'Film',
      deliveryMode: 'Remote',
      amount: '5000',
      engagementType: 'Sponsorship',
      engagementNiche: 'n'.repeat(161),
      engagementFields: { ...emptyEngagementFields('Talent', 'Sponsorship'), amount_needed: 'a'.repeat(501) },
    },
    { role: 'talent', media: { ready: 1, uploading: 0, failed: 0 } },
  )
  assert.match(errors.engagementNiche, /160/)
  assert.match(errors.engagement_amount_needed, /500/)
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

test('normalizeEngagementPayload rejects invalid status or mismatched role mode', () => {
  const badStatus = normalizeEngagementPayload({ engagement_status: 'Agency' })
  assert.equal(badStatus.ok, false)
  const badType = normalizeEngagementPayload({ engagement_type: 'Mystery Deal' })
  assert.equal(badType.ok, false)
  const mismatch = normalizeEngagementPayload({ engagement_status: 'Client' }, { role: 'talent' })
  assert.equal(mismatch.ok, false)
  assert.match(mismatch.error, /Talent mode/)
  const defaulted = normalizeEngagementPayload({ engagement_type: 'Sponsorship' }, { role: 'client' })
  assert.equal(defaulted.ok, true)
  assert.equal(defaulted.value.engagement_status, 'Client')
})

test('Talent and Client copy, legacy hydration, and preview stay synchronized with Hat mode', () => {
  const talentCopy = roleCopy('talent')
  assert.equal(talentCopy.listingLabel, 'Offering')
  assert.equal(talentCopy.requirementsLabel, 'About this service')
  assert.equal(talentCopy.rateUnitLabel, 'Rate unit')
  assert.equal(talentCopy.openSwitch, 'Open for bookings')

  const clientCopy = roleCopy('client')
  assert.equal(clientCopy.listingLabel, 'Hiring')
  assert.equal(clientCopy.requirementsLabel, 'Job requirements')
  assert.equal(clientCopy.rateUnitLabel, 'Pay unit')
  assert.equal(clientCopy.openSwitch, 'Open for applications')
  assert.doesNotMatch(clientCopy.requirementsPlaceholder, /\bskill/i)

  const legacyClientHydrated = hydrateForm({
    role: 'client',
    engagement_status: 'Talent',
    engagement_type: 'Paid Booking',
    availability: true,
  })
  assert.equal(legacyClientHydrated.engagementStatus, 'Client')

  const preview = buildPreview(
    {
      ...emptyForm({ role: 'talent', country: 'Nigeria' }),
      hatName: 'Studio Session',
      category: 'Music & Audio',
      description: 'Warm analog mix',
      requirements: 'Full stem mixing and mastering',
      city: 'Lagos',
      amount: '40000',
      deliveryMode: 'Remote',
      engagementNiche: 'Afrobeats Mixing & Mastering',
    },
    { role: 'talent' },
  )
  assert.equal(preview.listingLabel, 'Offering')
  assert.equal(preview.title, 'Afrobeats Mixing & Mastering')
  assert.equal(preview.location, 'Lagos')
  assert.equal(preview.engagement.status, 'Talent')
  assert.equal(preview.engagement.niche, 'Afrobeats Mixing & Mastering')
})

test('media requirement and mandatory fields sync with engagement type on frontend and API', async () => {
  assert.equal(getEngagementSpec('Talent', 'Paid Booking').mediaRequired, true)
  assert.equal(getEngagementSpec('Talent', 'Audition / Tryout').mediaRequired, true)
  assert.equal(getEngagementSpec('Talent', 'Exhibition / Showcase').mediaRequired, true)
  assert.equal(getEngagementSpec('Talent', 'Sponsorship').mediaRequired, false)
  assert.equal(getEngagementSpec('Talent', 'Collaboration').mediaRequired, false)
  assert.equal(getEngagementSpec('Talent', 'Hire').mediaRequired, false)
  assert.equal(getEngagementSpec('Client', 'Paid Booking').mediaRequired, false)

  // Missing mandatory fields are all flagged together
  const missingErrors = validateForm(emptyForm({ role: 'talent', country: 'Nigeria' }), {
    role: 'talent',
    media: { ready: 0, uploading: 0, failed: 0 },
  })
  for (const key of [
    'hatName',
    'category',
    'description',
    'engagementNiche',
    'media',
    'amount',
    'deliveryMode',
    'city',
  ]) {
    assert.ok(missingErrors[key], `Expected mandatory validation error for ${key}`)
  }
  assert.equal(missingErrors.requirements, undefined)

  // Talent Sponsorship needs zero media and passes once fields are filled
  const talentSponsorship = {
    ...emptyForm({ role: 'talent', country: 'Nigeria', lga: 'Yaba' }),
    hatName: 'Campus Tour Sponsor',
    category: 'Performing Arts & Entertainment',
    description: 'Live campus performance tour',
    requirements: 'Looking for headline production sponsorship across three schools.',
    deliveryMode: 'Physical',
    amount: '100000',
    engagementType: 'Sponsorship',
    engagementNiche: 'Campus Music Tour',
    engagementFields: {
      amount_needed: '100000 NGN',
      why_needed: 'Sound and stage lighting',
      sponsor_gets: 'Stage branding and mentions',
      duration: '1 month',
    },
  }
  assert.deepEqual(
    validateForm(talentSponsorship, { role: 'talent', media: { ready: 0, uploading: 0, failed: 0 } }),
    {},
  )

  const talentId = randomUUID()
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role)
     VALUES ($1, 'Tour Talent', 'tourtalent', 'tourtalent@test.local', 'hash', 'talent')`,
    [talentId],
  )

  // API allows Talent Sponsorship Hat without media and derives hat_title from engagement_niche
  const sponsorshipRes = await runHandler(
    hatsHandler,
    'POST',
    '/api/hats',
    talentId,
    buildPayload(talentSponsorship, { mode: 'create', role: 'talent', media: [] }),
  )
  assert.equal(sponsorshipRes.status, 201, JSON.stringify(sponsorshipRes.body))
  assert.equal(sponsorshipRes.body.hat.hat_title, 'Campus Music Tour')
  assert.deepEqual(sponsorshipRes.body.hat.media, [])

  // API still requires media for Talent Paid Booking
  const paidRes = await runHandler(hatsHandler, 'POST', '/api/hats', talentId, {
    ...buildPayload(talentSponsorship, { mode: 'create', role: 'talent', media: [] }),
    engagement_type: 'Paid Booking',
  })
  assert.equal(paidRes.status, 400)
  assert.match(paidRes.body.error, /Portfolio media is required for Paid Booking Talent Hats/)
})

test('Schedule skips validation and clears custom schedule when Mode is Full-time, Contract, or One-Off', async () => {
  const { ALL_WEEKDAYS, isScheduleActiveForMode } = await import('../src/lib/hatForm.js')
  assert.equal(isScheduleActiveForMode('Freelance'), true)
  assert.equal(isScheduleActiveForMode('Part-time'), true)
  assert.equal(isScheduleActiveForMode('Full-time'), false)
  assert.equal(isScheduleActiveForMode('Contract'), false)
  assert.equal(isScheduleActiveForMode('One-Off'), false)

  const base = {
    ...emptyForm({ role: 'talent', country: 'Nigeria' }),
    hatName: 'Studio Lead',
    category: 'Music & Audio',
    description: 'Full-time studio sound engineer',
    requirements: 'In-house mixing, recording and production.',
    amount: '250000',
    deliveryMode: 'Physical',
    city: 'Lagos',
    engagementType: 'Sponsorship',
    engagementNiche: 'Sound Engineering',
    engagementFields: {
      amount_needed: '250000',
      why_needed: 'Console upgrade',
      sponsor_gets: 'Studio credits',
      duration: '1 year',
    },
    availableDays: [],
    flexibleHours: false,
    availableFrom: '',
    availableTo: '',
  }

  // Active mode requires days & times
  const freelanceErrors = validateForm({ ...base, hatType: 'Freelance' }, { role: 'talent', media: { ready: 0, uploading: 0, failed: 0 } })
  assert.ok(freelanceErrors.availableDays)
  assert.ok(freelanceErrors.availableFrom)

  // Inactive modes pass validation and send canonical schedule without custom times
  for (const mode of ['Full-time', 'Contract', 'One-Off']) {
    const errors = validateForm({ ...base, hatType: mode }, { role: 'talent', media: { ready: 0, uploading: 0, failed: 0 } })
    assert.deepEqual(errors, {})
    assert.match(inactiveScheduleNote(mode), new RegExp(`Schedule is inactive for ${mode} engagement type`))
    const payload = buildPayload({ ...base, hatType: mode }, { mode: 'create', role: 'talent', media: [] })
    assert.deepEqual(payload.available_days, ALL_WEEKDAYS)
    assert.equal(payload.available_from, null)
    assert.equal(payload.available_to, null)
    const preview = buildPreview({ ...base, hatType: mode }, { role: 'talent' })
    assert.equal(preview.hours, '')
  }
})

test('Pricing and Rate unit synchronize cleanly with Niche and Engagement type', async () => {
  assert.deepEqual(pricingSyncForNiche('Paid Booking'), { type: 'Paid Booking', priceActive: true, priceTypeActive: true })
  assert.deepEqual(pricingSyncForNiche('Post a Challenge'), { type: 'Post a Challenge', priceActive: true, priceTypeActive: false })
  assert.deepEqual(pricingSyncForNiche('Volunteer / Exposure'), { type: 'Volunteer / Exposure', priceActive: false, priceTypeActive: false })
  assert.deepEqual(pricingSyncForNiche('Collaboration'), { type: 'Collaboration', priceActive: false, priceTypeActive: false })
  assert.deepEqual(pricingSyncForNiche('Audition / Tryout'), { type: 'Audition / Tryout', priceActive: false, priceTypeActive: false })

  assert.deepEqual(allowedRateUnitsForMode('Full-time').map((u) => u.value), ['month', 'year'])
  assert.equal(syncRateUnitForMode('Full-time', 'hr'), 'month')
  assert.equal(syncRateUnitForMode('One-Off', 'year'), 'hr')

  const volunteer = {
    ...emptyForm({ role: 'talent', country: 'Nigeria', lga: 'Abuja' }),
    hatName: 'Community Mentor',
    category: 'Education & Training',
    description: 'Free weekend tutoring',
    deliveryMode: 'Remote',
    engagementType: 'Volunteer / Exposure',
    engagementNiche: 'Math tutoring',
    engagementFields: {
      what_i_offer: 'Algebra coaching',
      what_i_want_to_gain: 'Verified teaching proof',
      hours_available: '4 hours per week',
    },
  }
  assert.deepEqual(validateForm(volunteer, { role: 'talent', media: { ready: 0, uploading: 0, failed: 0 } }), {})
  const payload = buildPayload(volunteer, { mode: 'create', role: 'talent', media: [] })
  assert.equal(payload.rate, null)
  assert.equal(payload.price_min, null)
  assert.equal(payload.price_max, null)
  assert.equal(payload.rate_unit, null)

  const talentId = randomUUID()
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role)
     VALUES ($1, 'Vol Talent', 'voltalent', 'voltalent@test.local', 'hash', 'talent')`,
    [talentId],
  )
  const createRes = await runHandler(hatsHandler, 'POST', '/api/hats', talentId, payload)
  assert.equal(createRes.status, 201, JSON.stringify(createRes.body))
  assert.equal(createRes.body.hat.rate, null)
})
