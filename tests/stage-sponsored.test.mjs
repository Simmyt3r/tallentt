import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

const sponsorId = randomUUID()
const hostId = randomUUID()
const talent1 = randomUUID()
const talent2 = randomUUID()
const talent3 = randomUUID()
const viewer1 = randomUUID()
const adminId = randomUUID()

const stream1 = randomUUID()
const stream2 = randomUUID()
const stream3 = randomUUID()

let db, pool, stage, games, sponsored

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool

  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/live-support.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-live-stage-competitions-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-associates-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-physical-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-games-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-vault-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-sponsored-2026-12.sql', import.meta.url), 'utf8'))

  for (const [id, username, role, isAdmin, nin] of [
    [sponsorId, 'sp_funder', 'client', false, 'nin_sp'],
    [hostId, 'sp_host', 'talent', false, 'nin_ho'],
    [talent1, 'sp_t1', 'talent', false, 'nin_t1'],
    [talent2, 'sp_t2', 'talent', false, 'nin_t2'],
    [talent3, 'sp_t3', 'talent', false, 'nin_t3'],
    [viewer1, 'sp_viewer', 'client', false, 'nin_vw'],
    [adminId, 'sp_owner_admin', 'dual', true, 'nin_ad'],
  ]) {
    await pool.query(
      `INSERT INTO users(id, username, full_name, email, password_hash, role, is_admin, nin_hash)
       VALUES($1, $2, $2, $3, 'hash', $4, $5, $6)`,
      [id, username, `${username}@example.test`, role, isAdmin, nin],
    )
  }

  await pool.query(`INSERT INTO wallets(user_id, balance) VALUES($1, 100000)`, [sponsorId])

  for (const [sid, uid, path] of [
    [stream1, talent1, `sp-${stream1}`],
    [stream2, talent2, `sp-${stream2}`],
    [stream3, talent3, `sp-${stream3}`],
  ]) {
    await pool.query(
      `INSERT INTO live_streams(id, talent_id, title, category, status, media_status, stream_path)
       VALUES($1, $2, 'Sponsor Stream', 'Music', 'live', 'connected', $3)`,
      [sid, uid, path],
    )
  }

  stage = await import('../api/_lib/stageCompetitions.js')
  games = await import('../api/_lib/stageGames.js')
  sponsored = await import('../api/_lib/stageSponsored.js')
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('20/24/56 distribution math and 1v1 winner receives exact 56% participant pool while onlooker pool stays blocked pending owner approval', async () => {
  const match = await games.createStageGameMatch(talent1, { game_code: 'chess', opponent_id: talent2 })
  await games.stageGameAction(talent2, { action: 'game_join', match_id: match.id })

  const created = await sponsored.createSponsoredChallenge(sponsorId, {
    game_match_id: match.id,
    challenge_mode: 'one_v_one',
    total_pool_naira: 10000,
  })
  assert.equal(Number(created.challenge.platform_share_naira), 2000) // 20%
  assert.equal(Number(created.challenge.onlooker_pool_naira), 2400) // 24%
  assert.equal(Number(created.challenge.participant_pool_naira), 5600) // 56%

  // Play Fool's Mate -> talent2 wins 1v1
  await games.stageGameAction(talent1, { action: 'game_move', match_id: match.id, from: 'f2', to: 'f3' })
  await games.stageGameAction(talent2, { action: 'game_move', match_id: match.id, from: 'e7', to: 'e5' })
  await games.stageGameAction(talent1, { action: 'game_move', match_id: match.id, from: 'g2', to: 'g4' })
  await games.stageGameAction(talent2, { action: 'game_move', match_id: match.id, from: 'd8', to: 'h4' })

  const settled = await sponsored.settleSponsoredChallenge(sponsorId, { sponsored_id: created.challenge.id })
  // Participant & platform settle, but 24% onlooker pool MUST remain blocked pending owner approval
  assert.equal(settled.blocked, true)
  assert.equal(settled.challenge.status, 'blocked_pending_approval')
  assert.equal(settled.challenge.platform_settled, true)
  assert.equal(settled.challenge.participant_settled, true)
  assert.equal(settled.challenge.onlooker_settled, false)

  const { rows: w2 } = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [talent2])
  assert.equal(Number(w2[0].balance), 5600)
})

test('Multi-participant sponsored challenge discloses split and blocks starting until every participant accepts', async () => {
  const comp = await stage.createStageCompetition(hostId, {
    title: 'Sponsored Multi-Talent Finale',
    category: 'Music',
    stage_type: 'live',
    max_contestants: 4,
  })
  await stage.stageCompetitionAction(talent1, { action: 'stage_join', competition_id: comp.id, stream_id: stream1 })
  await stage.stageCompetitionAction(talent2, { action: 'stage_join', competition_id: comp.id, stream_id: stream2 })
  await stage.stageCompetitionAction(talent3, { action: 'stage_join', competition_id: comp.id, stream_id: stream3 })

  const sp = await sponsored.createSponsoredChallenge(sponsorId, {
    competition_id: comp.id,
    challenge_mode: 'multi_participant',
    total_pool_naira: 20000,
    participant_split_plan: [
      { rank: 1, share_bps: 6000, label: 'Winner' },
      { rank: 2, share_bps: 4000, label: 'Runner-up' },
    ],
  })
  assert.equal(Number(sp.challenge.platform_share_naira), 4000)
  assert.equal(Number(sp.challenge.onlooker_pool_naira), 4800)
  assert.equal(Number(sp.challenge.participant_pool_naira), 11200)

  // Starting before acceptance MUST block with 409
  await assert.rejects(
    stage.stageCompetitionAction(hostId, { action: 'stage_start', competition_id: comp.id }),
    (err) => err.status === 409,
  )

  // Only 2 of 3 accept -> still blocked
  await sponsored.acceptSponsoredSplit(talent1, { sponsored_id: sp.challenge.id })
  await sponsored.acceptSponsoredSplit(talent2, { sponsored_id: sp.challenge.id })
  await assert.rejects(
    stage.stageCompetitionAction(hostId, { action: 'stage_start', competition_id: comp.id }),
    (err) => err.status === 409,
  )

  // 3rd participant accepts -> start succeeds!
  await sponsored.acceptSponsoredSplit(talent3, { sponsored_id: sp.challenge.id })
  await stage.stageCompetitionAction(hostId, { action: 'stage_start', competition_id: comp.id })

  await stage.stageCompetitionAction(viewer1, { action: 'stage_vote', competition_id: comp.id, talent_id: talent1 })
  await stage.stageCompetitionAction(sponsorId, { action: 'stage_vote', competition_id: comp.id, talent_id: talent2 })
  await stage.stageCompetitionAction(hostId, { action: 'stage_complete', competition_id: comp.id })

  await sponsored.settleSponsoredChallenge(hostId, { sponsored_id: sp.challenge.id })
  // Check talent1 gained 60% of 11200 = 6720
  const { rows: w1 } = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [talent1])
  assert.equal(Number(w1[0].balance), 6720)
})

test('Walkover allocation is configurable and remains blocked until explicit owner approval', async () => {
  const match = await games.createStageGameMatch(talent3, { game_code: 'draughts', opponent_id: talent1 })
  await games.stageGameAction(talent1, { action: 'game_join', match_id: match.id })

  const sp = await sponsored.createSponsoredChallenge(sponsorId, {
    game_match_id: match.id,
    challenge_mode: 'one_v_one',
    total_pool_naira: 5000,
  })

  await games.stageGameAction(talent3, { action: 'game_resign', match_id: match.id })

  // Unapproved walkover settlement must remain blocked (no wallet release)
  const blocked = await sponsored.settleSponsoredChallenge(adminId, { sponsored_id: sp.challenge.id })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blocked, true)
  assert.equal(blocked.block_type, 'walkover_pending_owner_approval')
  assert.equal(blocked.participant_settled, false)

  // Configuring walkover rule without owner approval confirmation MUST stay pending_owner_approval
  await assert.rejects(
    sponsored.adminConfigureSponsorPolicy(adminId, {
      walkover_allocation_rule: 'award_advancing_participant',
      approve_walkover: true,
      owner_confirmation: 'wrong confirmation',
    }),
    (err) => err.status === 403,
  )

  const cfgOnly = await sponsored.adminConfigureSponsorPolicy(adminId, {
    walkover_allocation_rule: 'award_advancing_participant',
  })
  assert.equal(cfgOnly.policy.walkover_approval_status, 'pending_owner_approval')

  // Explicit owner approval unlocks walkover and onlooker rules
  const approved = await sponsored.adminConfigureSponsorPolicy(adminId, {
    walkover_allocation_rule: 'award_advancing_participant',
    approve_walkover: true,
    owner_confirmation: 'OWNER APPROVE WALKOVER',
  })
  assert.equal(approved.policy.walkover_approval_status, 'owner_approved')

  // Now settling proceeds to award participant pool (2800 = 56% of 5000) to talent1
  const beforeBal = Number((await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [talent1])).rows[0]?.balance || 0)
  await sponsored.settleSponsoredChallenge(adminId, { sponsored_id: sp.challenge.id })
  const afterBal = Number((await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [talent1])).rows[0]?.balance || 0)
  assert.equal(afterBal - beforeBal, 2800)
})
