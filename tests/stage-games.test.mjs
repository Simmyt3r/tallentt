import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

const playerW = randomUUID()
const playerB = randomUUID()
const adminId = randomUUID()

let db, pool, games, draughtsEngine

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

  for (const [id, username, role, isAdmin] of [
    [playerW, 'game_white', 'talent', false],
    [playerB, 'game_black', 'dual', false],
    [adminId, 'game_admin', 'dual', true],
  ]) {
    await pool.query(
      `INSERT INTO users(id, username, full_name, email, password_hash, role, is_admin)
       VALUES($1, $2, $2, $3, 'hash', $4, $5)`,
      [id, username, `${username}@example.test`, role, isAdmin],
    )
  }

  games = await import('../api/_lib/stageGames.js')
  draughtsEngine = await import('../shared/games/draughtsEngine.js')
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('Catalog exposes Chess & Draughts first and blocks Phase 2 scoped games (Ludo, Word Games, Ayo)', async () => {
  const data = await games.listStageGames(playerW)
  const byCode = Object.fromEntries(data.catalog.map((c) => [c.game_code, c]))

  assert.equal(byCode.chess.playable, true)
  assert.equal(byCode.draughts.playable, true)
  for (const scoped of ['ludo', 'word_games', 'ayo']) {
    assert.ok(byCode[scoped], `expected ${scoped} in catalog`)
    assert.equal(byCode[scoped].scope_stage, 'structured_phase2')
    assert.equal(byCode[scoped].playable, false)
    await assert.rejects(
      games.createStageGameMatch(playerW, { game_code: scoped }),
      (err) => err.status === 409,
    )
  }
})

test('Chess authoritative move validation, checkmate result, and no public chat', async () => {
  const created = await games.createStageGameMatch(playerW, {
    game_code: 'chess',
    opponent_id: playerB,
  })
  await games.stageGameAction(playerB, { action: 'game_join', match_id: created.id })

  const beforeMatch = await games.getStageGameMatch(playerW, created.id)
  assert.equal(beforeMatch.public_chat_enabled, false)
  assert.equal(beforeMatch.match.public_chat_enabled, false)

  // Illegal chess move (knight jumping to invalid square)
  await assert.rejects(
    games.stageGameAction(playerW, { action: 'game_move', match_id: created.id, from: 'e2', to: 'e5' }),
    (err) => err.status === 400,
  )

  // Out-of-turn blocked
  await assert.rejects(
    games.stageGameAction(playerB, { action: 'game_move', match_id: created.id, from: 'e7', to: 'e5' }),
    (err) => err.status === 409,
  )

  // Fool's mate
  await games.stageGameAction(playerW, { action: 'game_move', match_id: created.id, from: 'f2', to: 'f3' })
  await games.stageGameAction(playerB, { action: 'game_move', match_id: created.id, from: 'e7', to: 'e5' })
  await games.stageGameAction(playerW, { action: 'game_move', match_id: created.id, from: 'g2', to: 'g4' })
  const mate = await games.stageGameAction(playerB, { action: 'game_move', match_id: created.id, from: 'd8', to: 'h4' })

  assert.equal(mate.status, 'completed')
  assert.equal(mate.winner_id, playerB)
  assert.equal(mate.result_reason, 'checkmate')
  assert.match(mate.notation, /#$/)
})

test('Chess tie handling via mutual draw agreement and self-accept guard', async () => {
  const created = await games.createStageGameMatch(playerW, { game_code: 'chess', opponent_id: playerB })
  await games.stageGameAction(playerB, { action: 'game_join', match_id: created.id })

  await games.stageGameAction(playerW, { action: 'game_offer_draw', match_id: created.id })
  await assert.rejects(
    games.stageGameAction(playerW, { action: 'game_accept_draw', match_id: created.id }),
    (err) => err.status === 403,
  )

  const drawn = await games.stageGameAction(playerB, { action: 'game_accept_draw', match_id: created.id })
  assert.equal(drawn.status, 'draw')
  assert.equal(drawn.result_reason, 'mutual_agreement')

  const detail = await games.getStageGameMatch(playerW, created.id)
  assert.equal(detail.match.winner_id, null)
  assert.equal(detail.match.status, 'draw')
})

test('Draughts mandatory capture, multi-jump continuation, and resignation outcome', async () => {
  // Engine unit verification for multi-jump & mandatory capture
  const board = Array.from({ length: 8 }, () => Array(8).fill(null))
  board[6][1] = 'w' // b2
  board[5][2] = 'b' // c3
  board[3][2] = 'b' // c5
  board[6][5] = 'w' // f2 (non-capturing piece)
  const state = { board, turn: 'w', mustContinueFrom: null, noProgressMoves: 0 }

  // Non-capturing step f2-e3 must be rejected because capture b2xd4 is mandatory
  const nonCap = draughtsEngine.applyDraughtsMove(state, { from: 'f2', to: 'e3' })
  assert.equal(nonCap.valid, false)
  assert.match(nonCap.error, /Mandatory capture/)

  // First jump b2 -> d4 must keep turn on White with mustContinueFrom = 'd4'
  const firstJump = draughtsEngine.applyDraughtsMove(state, { from: 'b2', to: 'd4' })
  assert.equal(firstJump.valid, true)
  assert.equal(firstJump.continuesTurn, true)
  assert.equal(firstJump.nextState.turn, 'w')
  assert.equal(firstJump.nextState.mustContinueFrom, 'd4')

  // Moving another piece during multi-jump fails
  const wrongPiece = draughtsEngine.applyDraughtsMove(firstJump.nextState, { from: 'f2', to: 'e3' })
  assert.equal(wrongPiece.valid, false)

  // Second jump d4 -> b6 finishes capture & wins by elimination
  const secondJump = draughtsEngine.applyDraughtsMove(firstJump.nextState, { from: 'd4', to: 'b6' })
  assert.equal(secondJump.valid, true)
  assert.equal(secondJump.outcome.status, 'completed')
  assert.equal(secondJump.outcome.reason, 'elimination')

  // DB-backed draughts match + resignation
  const match = await games.createStageGameMatch(playerW, { game_code: 'draughts', opponent_id: playerB })
  await games.stageGameAction(playerB, { action: 'game_join', match_id: match.id })
  await games.stageGameAction(playerW, { action: 'game_move', match_id: match.id, from: 'a3', to: 'b4' })

  const resigned = await games.stageGameAction(playerB, { action: 'game_resign', match_id: match.id })
  assert.equal(resigned.status, 'forfeited')
  assert.equal(resigned.winner_id, playerW)
  assert.equal(resigned.result_reason, 'resignation')
})

test('Disconnection grace window, reconnect heartbeat, and timeout forfeit', async () => {
  const created = await games.createStageGameMatch(playerW, {
    game_code: 'chess',
    opponent_id: playerB,
    disconnect_grace_seconds: 30,
  })
  await games.stageGameAction(playerB, { action: 'game_join', match_id: created.id })

  await games.stageGameAction(playerB, { action: 'game_disconnect', match_id: created.id })
  await assert.rejects(
    games.stageGameAction(playerW, { action: 'game_claim_disconnect_forfeit', match_id: created.id }),
    (err) => err.status === 409,
  )

  // Heartbeat reconnects Black and clears deadline
  const beat = await games.stageGameAction(playerB, { action: 'game_heartbeat', match_id: created.id })
  assert.equal(beat.reconnected, true)

  // Trigger disconnect again and expire deadline in DB
  await games.stageGameAction(playerB, { action: 'game_disconnect', match_id: created.id })
  await pool.query(
    `UPDATE stage_game_matches SET disconnect_deadline_at = NOW() - INTERVAL '5 seconds' WHERE id = $1`,
    [created.id],
  )

  const forfeit = await games.stageGameAction(playerW, {
    action: 'game_claim_disconnect_forfeit',
    match_id: created.id,
  })
  assert.equal(forfeit.status, 'forfeited')
  assert.equal(forfeit.winner_id, playerW)
  assert.equal(forfeit.result_reason, 'disconnect_forfeit')
})

test('Third-party games enforce commercial/provider license verification before enabling & respect revocation', async () => {
  // DB constraint rejects unverified enabled third-party insert
  await assert.rejects(
    pool.query(
      `INSERT INTO stage_game_catalog (game_code, display_name, scope_stage, is_first_party, is_skill_based, license_status, enabled)
       VALUES ('third_party:illegal_direct', 'Unlicensed', 'third_party', FALSE, TRUE, 'pending_verification', TRUE)`,
    ),
  )

  const reg = await games.adminGameLicensingAction(adminId, {
    operation: 'register_third_party',
    game_code: 'scrabble_pro',
    display_name: 'Tournament Scrabble',
    provider_name: 'Lexicon Studios',
  })
  assert.equal(reg.game.enabled, false)
  assert.equal(reg.game.license_status, 'pending_verification')

  // Cannot enable before license verification
  await assert.rejects(
    games.adminGameLicensingAction(adminId, {
      operation: 'enable_game',
      game_code: 'third_party:scrabble_pro',
    }),
    (err) => err.status === 403,
  )

  const verified = await games.adminGameLicensingAction(adminId, {
    operation: 'verify_license',
    game_code: 'third_party:scrabble_pro',
    provider_name: 'Lexicon Studios',
    license_reference: 'LIC-2026-LEX-009',
  })
  assert.equal(verified.game.license_status, 'verified')
  assert.equal(verified.game.license_verified_by, adminId)

  const enabled = await games.adminGameLicensingAction(adminId, {
    operation: 'enable_game',
    game_code: 'third_party:scrabble_pro',
  })
  assert.equal(enabled.game.enabled, true)

  const revoked = await games.adminGameLicensingAction(adminId, {
    operation: 'revoke_license',
    game_code: 'third_party:scrabble_pro',
  })
  assert.equal(revoked.game.enabled, false)
  assert.equal(revoked.game.license_status, 'revoked')
})
