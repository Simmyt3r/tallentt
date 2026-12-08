import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

let db, pool, discovery, awards, seals, orbit, hatIdHandler, signSession
const adminId = randomUUID()
const talentId = randomUUID()
const clientId = randomUUID()
const viewerId = randomUUID()
let talentHatId

const patch = async (path) => pool.query(await readFile(new URL('../' + path, import.meta.url), 'utf8'))

async function hatPatch(userId, body) {
  const req = {
    method: 'PATCH',
    url: `/api/hats/${talentHatId}`,
    query: { id: talentHatId },
    body,
    headers: {
      host: 'localhost',
      cookie: userId ? `cw_session=${signSession({ sub: userId })}` : '',
      'content-type': 'application/json',
    },
  }
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v },
    end(txt) { this.body = txt ? JSON.parse(txt) : null },
  }
  await hatIdHandler(req, res)
  return res
}

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool
  process.env.JWT_SECRET = 'discovery-hat-test-secret'

  await patch('db/schema.sql')
  await patch('db/patch-associates-2026-10.sql')
  await patch('db/patch-orbit-milestones-2026-11.sql')
  await patch('db/patch-employment-2026-10.sql')
  await patch('db/patch-wallet-peer-transfers-2026-11.sql')

  for (const [id, name, role, isAdmin] of [
    [adminId, 'dh_admin', 'dual', true],
    [talentId, 'dh_talent', 'talent', false],
    [clientId, 'dh_client', 'client', false],
    [viewerId, 'dh_viewer', 'client', false],
  ]) {
    await pool.query(
      `INSERT INTO users(id, username, full_name, email, password_hash, role, is_admin, created_at)
       VALUES($1, $2, $2, $3, 'hash', $4, $5, NOW() - INTERVAL '30 days')`,
      [id, name, `${name}@example.test`, role, isAdmin],
    )
  }

  const { rows } = await pool.query(
    `INSERT INTO hats(user_id, username, hat_title, hat_name, category, role, feed_visible, active)
     VALUES($1, 'dh_talent', 'Portrait Photographer', 'Portrait Hat', 'Photography', 'talent', TRUE, TRUE)
     RETURNING id`,
    [talentId],
  )
  talentHatId = rows[0].id
  await pool.query(
    `INSERT INTO hat_media(hat_id, url, public_id, type, screening_status)
     VALUES($1, 'https://example.test/dh1', 'dh_media_1', 'image', 'passed')`,
    [talentHatId],
  )

  await patch('db/patch-orbit-verified-2026-11.sql')
  await patch('db/patch-orbit-explorer-proof-2026-11.sql')

  discovery = await import('../api/_lib/qualifiedDiscovery.js')
  awards = await import('../api/_lib/verifiedMilestones.js')
  seals = await import('../api/_lib/milestoneSeals.js')
  orbit = await import('../api/_lib/accountOrbit.js')
  hatIdHandler = (await import('../api/hats/[id].js')).default
  signSession = (await import('../api/_lib/auth.js')).signSession
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('views never increment Orbit Score, KeepUp, or Hat allowance', async () => {
  const beforeOrbit = await orbit.accountOrbit(talentId)
  const beforeAllowance = await awards.hatAllowance(talentId)

  for (let i = 0; i < 5; i++) {
    const res = await hatPatch(viewerId, { action: 'view' })
    assert.equal(res.statusCode, 200)
  }

  const afterOrbit = await orbit.accountOrbit(talentId)
  const afterAllowance = await awards.hatAllowance(talentId)
  assert.equal(afterOrbit.score, beforeOrbit.score)
  assert.equal(afterOrbit.milestones.keep_up.points, 0)
  assert.equal(afterOrbit.milestones.verified.points, 0)
  assert.equal(afterAllowance.total, beforeAllowance.total)
})

test('Discovery session reuses open window while valid and rejects after expiry (410)', async () => {
  const open1 = await discovery.discoveryAction(viewerId, { action: 'discovery_open', hat_id: talentHatId })
  const open2 = await discovery.discoveryAction(viewerId, { action: 'discovery_open', hat_id: talentHatId })
  assert.equal(open2.session_id, open1.session_id)
  assert.equal(open2.reused, true)

  // Force expiration of session
  await pool.query(
    `UPDATE orbit_discovery_sessions SET opened_at = NOW() - INTERVAL '12 minutes', expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`,
    [open1.session_id],
  )
  await assert.rejects(
    () => discovery.discoveryAction(viewerId, { action: 'discovery_heartbeat', session_id: open1.session_id, visible: true }),
    (err) => err.status === 410,
  )
  await assert.rejects(
    () => discovery.discoveryAction(viewerId, { action: 'discovery_complete', session_id: open1.session_id }),
    (err) => err.status === 410,
  )

  // Reopening after expiry creates a new fresh session
  const open3 = await discovery.discoveryAction(viewerId, { action: 'discovery_open', hat_id: talentHatId })
  assert.notEqual(open3.session_id, open1.session_id)
})

test('Book, Collab, Hire and Sponsor milestones match configured weights and HAT capacity', async () => {
  // 1. Book (+5 points, +10 slots)
  const { rows: bookEscrows } = await pool.query(
    `INSERT INTO escrows(hat_id, client_id, talent_id, amount, status, work_status, released_at)
     VALUES($1, $2, $3, 40000, 'released', 'completed', NOW()) RETURNING id`,
    [talentHatId, clientId, talentId],
  )
  await pool.query(
    `INSERT INTO wallet_transactions(user_id, type, amount, balance_after, status, escrow_id)
     VALUES($1, 'escrow_release', 38000, 38000, 'success', $2)`,
    [talentId, bookEscrows[0].id],
  )
  const c1 = await pool.connect()
  try {
    await c1.query('BEGIN')
    const bookAward = await awards.awardCompletedBooking(c1, bookEscrows[0].id)
    assert.equal(bookAward.recorded, true)
    assert.equal(bookAward.points, 5)
    assert.equal(bookAward.hats_unlocked, 10)
    await c1.query('COMMIT')
  } finally {
    c1.release()
  }

  // 2. Collab (+3 points, +6 slots each)
  const collabCreate = await seals.milestoneSealAction(clientId, { action: 'seal_create', verb: 'Collab', source_id: bookEscrows[0].id })
  const collabSign = await seals.milestoneSealAction(talentId, { action: 'seal_sign', seal_id: collabCreate.seal_id })
  assert.equal(collabSign.status, 'sealed')
  assert.deepEqual(collabSign.awards.map((a) => [a.points, a.hats_unlocked]), [[3, 6], [3, 6]])

  // 3. Hire (+10 points, +10 slots each)
  const { rows: hireRows } = await pool.query(
    `INSERT INTO employment_agreements(employer_id, talent_id, status, terms, version, employer_accepted_at, talent_accepted_at, accepted_version)
     VALUES($1, $2, 'active', $3::jsonb, 1, NOW(), NOW(), 1) RETURNING id`,
    [clientId, talentId, JSON.stringify({ salary: 50000, talent: 'Photography', start_on: '2026-10-01', due_day: 5 })],
  )
  await pool.query(
    `INSERT INTO employment_salary_periods(agreement_id, month, due_on, paid_on, method, status, confirmed_at, received_on)
     VALUES($1, '2026-10', '2026-10-05', '2026-10-05', 'cash', 'confirmed', NOW(), '2026-10-05')`,
    [hireRows[0].id],
  )
  const hireCreate = await seals.milestoneSealAction(clientId, { action: 'seal_create', verb: 'Hire', source_id: hireRows[0].id })
  const hireSign = await seals.milestoneSealAction(talentId, { action: 'seal_sign', seal_id: hireCreate.seal_id })
  assert.deepEqual(hireSign.awards.map((a) => [a.points, a.hats_unlocked]), [[10, 10], [10, 10]])

  // 4. Sponsor (+5 points, +10 slots)
  const { rows: trRows } = await pool.query(
    `INSERT INTO wallet_transfer_requests(sender_id, recipient_id, client_token, amount)
     VALUES($1, $2, $3, 2000) RETURNING id`,
    [clientId, talentId, randomUUID()],
  )
  await pool.query(
    `INSERT INTO wallet_transactions(user_id, type, amount, balance_after, status, transfer_id)
     VALUES($1, 'wallet_transfer_sent', 2000, 0, 'success', $3),
           ($2, 'wallet_transfer_received', 2000, 2000, 'success', $3)`,
    [clientId, talentId, trRows[0].id],
  )
  const spCreate = await seals.milestoneSealAction(clientId, { action: 'seal_create', verb: 'Sponsor', source_id: trRows[0].id })
  const spSign = await seals.milestoneSealAction(talentId, { action: 'seal_sign', seal_id: spCreate.seal_id })
  assert.equal(spSign.awards.length, 1)
  assert.equal(spSign.awards[0].points, 5)
  assert.equal(spSign.awards[0].hats_unlocked, 10)

  // Verify recorded milestone weights match MILESTONE_POLICY
  const verifiedWeights = await awards.verifyMilestonePolicyWeights(pool)
  assert.equal(verifiedWeights.ok, true)
  assert.equal(verifiedWeights.checked, 6)
  assert.equal(verifiedWeights.mismatches.length, 0)
  assert.equal(verifiedWeights.policy.Book.points, 5)
  assert.equal(verifiedWeights.policy.Collab.points, 3)
  assert.equal(verifiedWeights.policy.Hire.points, 10)
  assert.equal(verifiedWeights.policy.Sponsor.points, 5)

  // Verify HAT unlock capacity reflects earned slots: 10 baseline + 10(Book) + 6(Collab) + 10(Hire) + 10(Sponsor) = 46
  const allowance = await awards.hatAllowance(talentId)
  assert.equal(allowance.total, 46)
})
