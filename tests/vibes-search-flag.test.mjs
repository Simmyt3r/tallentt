import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { testDatabase } from './database.mjs'

let db, pool, handler, signSession
const alice = randomUUID()
const bob = randomUUID()

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool
  process.env.JWT_SECRET = 'vibes-search-flag-test-secret'
  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-vibes-editor-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-online-presence-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(
    `INSERT INTO users(id, username, full_name, email, password_hash)
     VALUES ($1, 'maths101', 'Ada Lovelace', 'ada@example.test', 'test'),
            ($2, 'design_pro', 'Tunde Ogun', 'tunde@example.test', 'test')`,
    [alice, bob],
  )
  handler = (await import('../api/vibes/index.js')).default
  signSession = (await import('../api/_lib/auth.js')).signSession
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

async function http({ who = alice, method = 'GET', path = '/api/vibes', body = null } = {}) {
  const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
  Object.assign(request, {
    method,
    url: path,
    headers: { host: 'localhost', cookie: who ? `cw_session=${signSession({ sub: who })}` : '' },
  })
  const response = { statusCode: 200, setHeader() {}, end(raw) { this.body = JSON.parse(raw) } }
  await handler(request, response)
  return response
}

test('Vibes search matches username with or without ^ and @ prefixes', async () => {
  const p1 = await http({ who: alice, method: 'POST', body: { action: 'publish', text: 'Working on algebra notes' } })
  assert.equal(p1.statusCode, 201)
  const p2 = await http({ who: bob, method: 'POST', body: { action: 'publish', text: 'Brand logo exploration' } })
  assert.equal(p2.statusCode, 201)

  for (const term of ['maths101', '^maths101', '@maths101', 'MATHS101']) {
    const res = await http({ path: `/api/vibes?search=${encodeURIComponent(term)}` })
    assert.equal(res.statusCode, 200)
    assert.equal(res.body.posts.length, 1, `Expected 1 post for search "${term}"`)
    assert.equal(res.body.posts[0].username, 'maths101')
  }

  const lonePrefix = await http({ path: `/api/vibes?search=${encodeURIComponent('^')}` })
  assert.equal(lonePrefix.statusCode, 200)
  assert.equal(lonePrefix.body.posts.length, 0)
})

test('Vibes flag report and unreport toggle persists cleanly', async () => {
  const created = await http({ who: bob, method: 'POST', body: { action: 'publish', text: 'Check this post' } })
  const postId = created.body.id

  const reportRes = await http({
    who: alice,
    method: 'POST',
    body: { action: 'report', post_id: postId, reason: 'spam' },
  })
  assert.equal(reportRes.statusCode, 200)
  assert.equal(reportRes.body.reported, true)

  const afterReport = await http({ who: alice })
  assert.equal(afterReport.body.posts.find((p) => p.id === postId)?.reported_by_me, true)

  const unreportRes = await http({
    who: alice,
    method: 'POST',
    body: { action: 'unreport', post_id: postId },
  })
  assert.equal(unreportRes.statusCode, 200)
  assert.equal(unreportRes.body.reported, false)
  assert.equal(unreportRes.body.withdrawn, true)

  const afterUnreport = await http({ who: alice })
  assert.equal(afterUnreport.body.posts.find((p) => p.id === postId)?.reported_by_me, false)
})
