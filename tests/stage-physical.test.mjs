import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

const host = randomUUID()
const adminId = randomUUID()
const talentA = randomUUID()
const talentB = randomUUID()
const judge1 = randomUUID()
const judge2 = randomUUID()
const judge3 = randomUUID()
const judge4 = randomUUID()
const unverifiedUser = randomUUID()
const verifiedViewer = randomUUID()

const streamA1 = randomUUID()
const streamA2 = randomUUID()
const streamB1 = randomUUID()

let db, pool, stage, physicalCompId, oversightCompId

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool

  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/live-support.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-live-stage-competitions-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-associates-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-physical-2026-12.sql', import.meta.url), 'utf8'))

  const users = [
    [host, 'phys_host', 'talent', false, 'nin_host'],
    [adminId, 'phys_admin', 'dual', true, 'nin_admin'],
    [talentA, 'phys_talent_a', 'talent', false, 'nin_ta'],
    [talentB, 'phys_talent_b', 'dual', false, 'nin_tb'],
    [judge1, 'phys_judge_1', 'client', false, 'nin_j1'],
    [judge2, 'phys_judge_2', 'talent', false, 'nin_j2'],
    [judge3, 'phys_judge_3', 'dual', false, 'nin_j3'],
    [judge4, 'phys_judge_4', 'client', false, 'nin_j4'],
    [unverifiedUser, 'phys_unverified', 'client', false, null],
    [verifiedViewer, 'phys_verified_viewer', 'client', false, 'nin_vv'],
  ]
  for (const [id, username, role, isAdmin, ninHash] of users) {
    await pool.query(
      `INSERT INTO users(id, username, full_name, email, password_hash, role, is_admin, nin_hash)
       VALUES($1, $2, $2, $3, 'hash', $4, $5, $6)`,
      [id, username, `${username}@example.test`, role, isAdmin, ninHash],
    )
  }

  for (const [streamId, ownerId, path] of [
    [streamA1, talentA, `app-${streamA1}`],
    [streamA2, talentA, `app-${streamA2}`],
    [streamB1, talentB, `app-${streamB1}`],
  ]) {
    await pool.query(
      `INSERT INTO live_streams(id, talent_id, title, category, status, media_status, stream_path)
       VALUES($1, $2, 'Stage Stream', 'Music', 'live', 'connected', $3)`,
      [streamId, ownerId, path],
    )
  }

  stage = await import('../api/_lib/stageCompetitions.js')
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('Physical Stage invite-only entry, judge eligibility & max 3 judges', async () => {
  const created = await stage.createStageCompetition(host, {
    title: 'Lagos Physical Acoustic Clash',
    category: 'Music',
    stage_type: 'physical',
    invite_only: true,
    max_contestants: 4,
  })
  physicalCompId = created.id

  // Cannot join before accepting invite
  await assert.rejects(
    stage.stageCompetitionAction(talentA, {
      action: 'stage_join',
      competition_id: physicalCompId,
      stream_id: streamA1,
    }),
    { status: 403 },
  )

  // Unverified user cannot be invited as a judge
  await assert.rejects(
    stage.stageCompetitionAction(host, {
      action: 'stage_invite',
      competition_id: physicalCompId,
      username: 'phys_unverified',
      invite_role: 'judge',
    }),
    { status: 403 },
  )

  // Invite talentA and talentB as entrants; accept both
  await stage.stageCompetitionAction(host, {
    action: 'stage_invite',
    competition_id: physicalCompId,
    username: 'phys_talent_a',
    invite_role: 'entrant',
    note: 'Acoustic set round 1',
  })
  await stage.stageCompetitionAction(host, {
    action: 'stage_invite',
    competition_id: physicalCompId,
    username: 'phys_talent_b',
    invite_role: 'entrant',
  })
  await stage.stageCompetitionAction(talentA, {
    action: 'stage_respond_invite',
    competition_id: physicalCompId,
    invite_role: 'entrant',
    decision: 'accept',
  })
  await stage.stageCompetitionAction(talentB, {
    action: 'stage_respond_invite',
    competition_id: physicalCompId,
    invite_role: 'entrant',
    decision: 'accept',
  })

  await stage.stageCompetitionAction(talentA, {
    action: 'stage_join',
    competition_id: physicalCompId,
    stream_id: streamA1,
  })
  await stage.stageCompetitionAction(talentB, {
    action: 'stage_join',
    competition_id: physicalCompId,
    stream_id: streamB1,
  })

  // Entrant cannot be invited as judge
  await assert.rejects(
    stage.stageCompetitionAction(host, {
      action: 'stage_invite',
      competition_id: physicalCompId,
      username: 'phys_talent_a',
      invite_role: 'judge',
    }),
    { status: 409 },
  )

  // Seat 3 eligible judges, then reject a 4th
  for (const [jId, uname] of [
    [judge1, 'phys_judge_1'],
    [judge2, 'phys_judge_2'],
    [judge3, 'phys_judge_3'],
  ]) {
    await stage.stageCompetitionAction(host, {
      action: 'stage_invite',
      competition_id: physicalCompId,
      username: uname,
      invite_role: 'judge',
    })
    await stage.stageCompetitionAction(jId, {
      action: 'stage_respond_invite',
      competition_id: physicalCompId,
      invite_role: 'judge',
      decision: 'accept',
    })
  }
  await assert.rejects(
    stage.stageCompetitionAction(host, {
      action: 'stage_invite',
      competition_id: physicalCompId,
      username: 'phys_judge_4',
      invite_role: 'judge',
    }),
    { status: 409 },
  )
})

test('Multi-camera setup & participant focus work without public chat', async () => {
  const added = await stage.stageCompetitionAction(talentA, {
    action: 'stage_register_camera',
    competition_id: physicalCompId,
    camera_label: 'Overhead Guitar Angle',
    camera_angle: 'overhead',
    stream_id: streamA2,
    is_primary: true,
  })
  assert.equal(added.ok, true)
  const camId = added.camera.id

  await stage.stageCompetitionAction(host, {
    action: 'stage_focus',
    competition_id: physicalCompId,
    talent_id: talentA,
    camera_id: camId,
  })

  const state = await stage.stageCompetition(verifiedViewer, physicalCompId)
  assert.equal(state.competition.focused_talent_id, talentA)
  assert.equal(state.competition.focused_camera_id, camId)
  assert.equal(state.public_chat_enabled, false)
  const entrantA = state.entrants.find((e) => e.talent_id === talentA)
  assert.equal(entrantA.cameras.length, 2)
})

test('Physical Stage enforces 70% judge + 30% verified viewer scoring & rejects unverified viewers', async () => {
  await stage.stageCompetitionAction(host, {
    action: 'stage_start',
    competition_id: physicalCompId,
  })

  // Unverified viewer vote rejected
  await assert.rejects(
    stage.stageCompetitionAction(unverifiedUser, {
      action: 'stage_vote',
      competition_id: physicalCompId,
      talent_id: talentA,
    }),
    { status: 403 },
  )

  // Judges cannot cast viewer votes
  await assert.rejects(
    stage.stageCompetitionAction(judge1, {
      action: 'stage_vote',
      competition_id: physicalCompId,
      talent_id: talentA,
    }),
    { status: 403 },
  )

  // Verified viewer votes for talentB (100% of verified viewer votes -> 30.00 viewer points)
  await stage.stageCompetitionAction(verifiedViewer, {
    action: 'stage_vote',
    competition_id: physicalCompId,
    talent_id: talentB,
  })

  // Judge panel scores: talentA avg 90 (63.00 pts), talentB avg 50 (35.00 pts)
  for (const jId of [judge1, judge2, judge3]) {
    await stage.stageCompetitionAction(jId, {
      action: 'stage_judge_score',
      competition_id: physicalCompId,
      talent_id: talentA,
      score: 90,
      criteria_note: 'Strong phrasing and stage presence',
    })
    await stage.stageCompetitionAction(jId, {
      action: 'stage_judge_score',
      competition_id: physicalCompId,
      talent_id: talentB,
      score: 50,
    })
  }

  const room = await stage.stageCompetition(verifiedViewer, physicalCompId)
  assert.equal(room.scoring_model.judge_weight_pct, 70)
  assert.equal(room.scoring_model.verified_viewer_weight_pct, 30)
  assert.equal(room.entrants[0].talent_id, talentB)
  assert.equal(room.entrants[0].judge_weighted_score, 35)
  assert.equal(room.entrants[0].viewer_weighted_score, 30)
  assert.equal(room.entrants[0].weighted_score, 65)

  assert.equal(room.entrants[1].talent_id, talentA)
  assert.equal(room.entrants[1].judge_weighted_score, 63)
  assert.equal(room.entrants[1].viewer_weighted_score, 0)
  assert.equal(room.entrants[1].weighted_score, 63)
})

test('Wait check rank order and admin oversight fallback when fewer than 3 judges', async () => {
  // Confirm 65 (talentB) beats 63 (talentA) cleanly in room above
  const room = await stage.stageCompetition(verifiedViewer, physicalCompId)
  assert.equal(room.entrants[0].talent_id, talentB)
  assert.equal(room.entrants[0].weighted_score, 65)
  assert.equal(room.entrants[1].talent_id, talentA)
  assert.equal(room.entrants[1].weighted_score, 63)

  await stage.stageCompetitionAction(host, {
    action: 'stage_complete',
    competition_id: physicalCompId,
  })

  // Create a second Physical Stage with no judges yet; cannot start until 3 judges or admin oversight
  const second = await stage.createStageCompetition(host, {
    title: 'Oversight Stage Battle',
    category: 'Dance',
    stage_type: 'physical',
    invite_only: false,
  })
  oversightCompId = second.id

  await stage.stageCompetitionAction(talentA, {
    action: 'stage_join',
    competition_id: oversightCompId,
    stream_id: streamA1,
  })
  await stage.stageCompetitionAction(talentB, {
    action: 'stage_join',
    competition_id: oversightCompId,
    stream_id: streamB1,
  })

  await assert.rejects(
    stage.stageCompetitionAction(host, {
      action: 'stage_start',
      competition_id: oversightCompId,
    }),
    { status: 409 },
  )

  // Admin enables oversight -> competition can now start with oversight
  await stage.adminStageOversight(adminId, {
    competition_id: oversightCompId,
    operation: 'enable_oversight',
  })
  const started = await stage.stageCompetitionAction(host, {
    action: 'stage_start',
    competition_id: oversightCompId,
  })
  assert.equal(started.ok, true)

  // Blocked pair enforcement: judge4 blocked with talentA cannot be appointed
  await pool.query(
    `INSERT INTO associate_links(member_low, member_high, status, requester_id)
     VALUES(LEAST($1::uuid, $2::uuid), GREATEST($1::uuid, $2::uuid), 'blocked', $1)
     ON CONFLICT DO NOTHING`,
    [talentA, judge4],
  )
  await assert.rejects(
    stage.stageCompetitionAction(host, {
      action: 'stage_invite',
      competition_id: oversightCompId,
      username: 'phys_judge_4',
      invite_role: 'judge',
    }),
    { status: 403 },
  )

  const wallets = await pool.query('SELECT COUNT(*)::int AS n FROM wallet_transactions')
  assert.equal(wallets.rows[0].n, 0)
})
