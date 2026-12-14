import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { readFile } from 'node:fs/promises'
import { testDatabase } from './database.mjs'
import { autoCraftHatPurpose, craftHatPurpose } from '../shared/hatPurpose.js'

let database, pool, hatHandler, hatsHandler, signSession
const owner = randomUUID()
const visitor = randomUUID()
const hatIds = []

before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool
  process.env.JWT_SECRET = 'bentofield-test-secret'
  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  signSession = (await import('../api/_lib/auth.js')).signSession
  hatHandler = (await import('../api/hats/[id].js')).default
  hatsHandler = (await import('../api/hats/index.js')).default

  for (const [id, username, fullName] of [
    [owner, 'creator', 'Creator Person'],
    [visitor, 'viewer', 'Visitor Person'],
  ]) {
    await pool.query(
      `INSERT INTO users (id, full_name, username, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'test', 'dual')`,
      [id, fullName, username, `${username}@example.test`],
    )
  }

  for (let i = 0; i < 5; i++) {
    const id = randomUUID()
    hatIds.push(id)
    await pool.query(
      `INSERT INTO hats (
         id, user_id, username, hat_title, hat_name, category, role,
         engagement_status, engagement_type, engagement_niche,
         orbit_score, active, feed_visible, created_at
       )
       VALUES ($1, $2, 'creator', $3, $4, 'Film', 'talent', 'Talent', $5, $6, $7, true, true, NOW() - ($8::int * interval '1 minute'))`,
      [
        id,
        owner,
        `Niche ${i}`,
        `Package ${i}`,
        i === 0 ? 'Sponsorship' : 'Paid Booking',
        i === 0 ? 'Campus Documentary Tour' : `Commercial Shoot ${i}`,
        50 - i,
        i,
      ],
    )
  }
})

after(async () => {
  await database?.close()
  delete global.__tworldPool
})

async function request(handler, url, { who = owner, method = 'GET', body } = {}) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
  Object.assign(req, {
    method,
    url,
    query: {},
    headers: {
      host: 'localhost',
      cookie: who ? `cw_session=${signSession({ sub: who })}` : '',
    },
  })
  const res = {
    statusCode: 200,
    setHeader() {},
    end(value) {
      this.body = JSON.parse(value)
    },
  }
  await handler(req, res)
  return res
}

test('craftHatPurpose builds concise title from engagement type and niche description and honors custom card_purpose', () => {
  const sponsorship = autoCraftHatPurpose({
    role: 'talent',
    engagement_type: 'Sponsorship',
    engagement_niche: 'Campus Documentary Tour',
    hat_name: 'Tour Doc',
  })
  assert.equal(sponsorship, 'Sponsorship for Campus Documentary Tour')
  const custom = craftHatPurpose({
    role: 'talent',
    engagement_type: 'Sponsorship',
    engagement_niche: 'Campus Documentary Tour',
    card_purpose: 'Back our 6-city documentary tour',
  })
  assert.equal(custom, 'Back our 6-city documentary tour')
})

test('only owner can customize card_purpose and reset it to auto', async () => {
  const hatId = hatIds[0]
  const denied = await request(hatHandler, `/api/hats/${hatId}`, {
    who: visitor,
    method: 'PATCH',
    body: { action: 'set_card_purpose', card_purpose: 'Hijacked title' },
  })
  assert.equal(denied.statusCode, 403)

  const tooLong = await request(hatHandler, `/api/hats/${hatId}`, {
    who: owner,
    method: 'PATCH',
    body: { action: 'set_card_purpose', card_purpose: 'x'.repeat(121) },
  })
  assert.equal(tooLong.statusCode, 400)

  const saved = await request(hatHandler, `/api/hats/${hatId}`, {
    who: owner,
    method: 'PATCH',
    body: { action: 'set_card_purpose', card_purpose: 'Sponsor our Documentary Roadshow' },
  })
  assert.equal(saved.statusCode, 200)
  assert.equal(saved.body.hat.card_purpose, 'Sponsor our Documentary Roadshow')

  const reset = await request(hatHandler, `/api/hats/${hatId}`, {
    who: owner,
    method: 'PATCH',
    body: { action: 'set_card_purpose', card_purpose: '' },
  })
  assert.equal(reset.statusCode, 200)
  assert.equal(reset.body.hat.card_purpose, null)
})

test('infinite scroll pagination returns deterministic non-overlapping pages and supports search', async () => {
  const p1 = await request(hatsHandler, '/api/hats?feed=1&limit=2', { who: visitor })
  assert.equal(p1.statusCode, 200)
  assert.equal(p1.body.hats.length, 2)
  assert.ok(p1.body.nextCursor)

  const p2 = await request(hatsHandler, `/api/hats?feed=1&limit=2&cursor=${encodeURIComponent(p1.body.nextCursor)}`, { who: visitor })
  assert.equal(p2.statusCode, 200)
  assert.equal(p2.body.hats.length, 2)
  assert.ok(p2.body.nextCursor)

  const p3 = await request(hatsHandler, `/api/hats?feed=1&limit=2&cursor=${encodeURIComponent(p2.body.nextCursor)}`, { who: visitor })
  assert.equal(p3.statusCode, 200)
  assert.equal(p3.body.hats.length, 1)
  assert.equal(p3.body.nextCursor, null)

  const allIds = [...p1.body.hats, ...p2.body.hats, ...p3.body.hats].map((h) => h.id)
  assert.equal(new Set(allIds).size, 5)

  const searched = await request(hatsHandler, '/api/hats?feed=1&search=Campus%20Documentary', { who: visitor })
  assert.equal(searched.statusCode, 200)
  assert.equal(searched.body.hats.length, 1)
  assert.equal(searched.body.hats[0].id, hatIds[0])
})

test('emoji reactions toggle/switch cleanly and reaction_counts are only exposed to owner on listings', async () => {
  const hatId = hatIds[0]
  const reactLove = await request(hatHandler, `/api/hats/${hatId}`, {
    who: visitor,
    method: 'PATCH',
    body: { action: 'like', reaction: 'love' },
  })
  assert.equal(reactLove.statusCode, 200)
  assert.equal(reactLove.body.hat.liked_by_me, true)
  assert.equal(reactLove.body.hat.my_reaction, 'love')
  assert.equal(reactLove.body.hat.reaction_counts.love, 1)

  // Public feed does not expose private reaction_counts breakdown to non-owner
  const visitorFeed = await request(hatsHandler, '/api/hats?feed=1', { who: visitor })
  const visitorHat = visitorFeed.body.hats.find((h) => h.id === hatId)
  assert.equal(visitorHat.liked_by_me, true)
  assert.equal(visitorHat.my_reaction, 'love')
  assert.equal(visitorHat.reaction_counts, undefined)

  // Owner My Hats receives private reaction_counts
  const ownerHats = await request(hatsHandler, `/api/hats?user_id=${owner}`, { who: owner })
  const ownerHat = ownerHats.body.hats.find((h) => h.id === hatId)
  assert.equal(ownerHat.reaction_counts.love, 1)
  assert.equal(ownerHat.reaction_counts.total, 1)

  // Switch reaction from love -> fire (count remains 1)
  const switchFire = await request(hatHandler, `/api/hats/${hatId}`, {
    who: visitor,
    method: 'PATCH',
    body: { action: 'like', reaction: 'fire' },
  })
  assert.equal(switchFire.body.hat.my_reaction, 'fire')
  assert.equal(switchFire.body.hat.likes, 1)

  // Clicking fire again removes reaction
  const unreact = await request(hatHandler, `/api/hats/${hatId}`, {
    who: visitor,
    method: 'PATCH',
    body: { action: 'like', reaction: 'fire' },
  })
  assert.equal(unreact.body.hat.liked_by_me, false)
  assert.equal(unreact.body.hat.my_reaction, null)
  assert.equal(unreact.body.hat.likes, 0)
})
