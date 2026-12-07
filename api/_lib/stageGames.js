// Authoritative Stage Game Challenge engine (Chess & Draughts active,
// Ludo / Word Games / Ayo scoped, third-party commercial licensing gates).
import { query, getClient } from './db.js'
import { assertNoBlockBetween } from './physicalStage.js'
import { awardStageAchievement, recordStageActivity, vaultSchemaInstalled } from './stageVault.js'
import { assertSponsoredChallengeReadyToStart } from './stageSponsored.js'
import { assertSkillOnlyGame } from './stakingSafety.js'
import { applyChessMove, initialChessState, legalChessMoves } from '../../shared/games/chessEngine.js'
import { applyDraughtsMove, initialDraughtsState, legalDraughtsMoves } from '../../shared/games/draughtsEngine.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const GAME_CODE_RE = /^[a-z0-9_:-]{2,64}$/
const bad = (status, message) => Object.assign(new Error(message), { status })

async function assertGamesInstalled(db = { query }) {
  const { rows } = await db.query(`SELECT
    to_regclass('stage_game_catalog') IS NOT NULL AS cat,
    to_regclass('stage_game_matches') IS NOT NULL AS matches,
    to_regclass('stage_game_moves') IS NOT NULL AS moves`)
  const r = rows[0] || {}
  if (!r.cat || !r.matches || !r.moves) {
    throw bad(503, 'Apply the Stage Game Challenges migration in Admin first.')
  }
}

function assertPlayableCatalogEntry(row) {
  if (!row) throw bad(404, 'Unknown Stage game.')
  if (row.scope_stage === 'structured_phase2') {
    throw bad(409, `${row.display_name} is structured for the next phase. Chess and Draughts are active first.`)
  }
  if (row.scope_stage === 'third_party') {
    const licensed =
      row.license_status === 'verified' &&
      Boolean(row.license_verified_by) &&
      Boolean(row.license_verified_at) &&
      Boolean(row.provider_name) &&
      Boolean(row.license_reference)
    if (!licensed) {
      throw bad(403, 'Verified commercial and provider licensing is required before enabling third-party games.')
    }
  }
  if (!row.enabled) {
    throw bad(409, `${row.display_name} is currently disabled.`)
  }
  if (!['chess', 'draughts'].includes(row.game_code)) {
    throw bad(501, `${row.display_name} has licensing verified, awaiting dedicated game runtime module.`)
  }
}

export async function listStageGames(userId = null) {
  await assertGamesInstalled()
  const [{ rows: catalog }, { rows: matches }] = await Promise.all([
    query(
      `SELECT game_code, display_name, scope_stage, is_first_party, is_skill_based,
         provider_name, license_status, license_reference, license_verified_at, enabled, spec_metadata
       FROM stage_game_catalog
       ORDER BY CASE scope_stage WHEN 'active_phase1' THEN 0 WHEN 'structured_phase2' THEN 1 ELSE 2 END, display_name ASC`,
    ),
    query(
      `SELECT m.id, m.game_code, m.status, m.turn_color, m.move_count, m.winner_id, m.result_reason,
         m.white_player_id, m.black_player_id, m.disconnect_grace_seconds, m.disconnected_player_id,
         m.disconnect_deadline_at, m.created_at, m.started_at, m.ended_at,
         w.username AS white_username, b.username AS black_username, win.username AS winner_username,
         c.display_name AS game_name
       FROM stage_game_matches m
       JOIN stage_game_catalog c ON c.game_code = m.game_code
       JOIN users w ON w.id = m.white_player_id
       LEFT JOIN users b ON b.id = m.black_player_id
       LEFT JOIN users win ON win.id = m.winner_id
       ORDER BY CASE m.status WHEN 'active' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, m.created_at DESC
       LIMIT 40`,
    ),
  ])

  return {
    catalog: catalog.map((g) => ({
      ...g,
      playable: g.enabled && ['chess', 'draughts'].includes(g.game_code),
      licensing_verified: g.is_first_party || g.license_status === 'verified',
    })),
    matches,
    viewer_id: userId,
  }
}

export async function getStageGameMatch(userId, matchId) {
  await assertGamesInstalled()
  if (!UUID.test(String(matchId || ''))) throw bad(400, 'Invalid game match ID.')
  const { rows } = await query(
    `SELECT m.*, c.display_name AS game_name, c.scope_stage,
       w.username AS white_username, w.full_name AS white_full_name,
       b.username AS black_username, b.full_name AS black_full_name,
       win.username AS winner_username
     FROM stage_game_matches m
     JOIN stage_game_catalog c ON c.game_code = m.game_code
     JOIN users w ON w.id = m.white_player_id
     LEFT JOIN users b ON b.id = m.black_player_id
     LEFT JOIN users win ON win.id = m.winner_id
     WHERE m.id = $1`,
    [matchId],
  )
  const match = rows[0]
  if (!match) throw bad(404, 'Game match not found.')

  const { rows: moves } = await query(
    `SELECT mv.move_number, mv.player_id, mv.move_notation, mv.move_payload, mv.created_at, u.username
     FROM stage_game_moves mv JOIN users u ON u.id = mv.player_id
     WHERE mv.match_id = $1 ORDER BY mv.move_number ASC LIMIT 500`,
    [matchId],
  )

  const playerColor =
    match.white_player_id === userId ? 'w' : match.black_player_id === userId ? 'b' : null
  let legalMoves = []
  if (match.status === 'active' && playerColor && match.turn_color === playerColor) {
    legalMoves =
      match.game_code === 'chess'
        ? legalChessMoves(match.state_json, playerColor)
        : match.game_code === 'draughts'
          ? legalDraughtsMoves(match.state_json, playerColor)
          : []
  }

  return {
    match,
    moves,
    player_color: playerColor,
    legal_moves: legalMoves,
    public_chat_enabled: false,
  }
}

export async function createStageGameMatch(userId, body) {
  await assertGamesInstalled()
  const gameCode = String(body?.game_code || '').trim().toLowerCase()
  if (!GAME_CODE_RE.test(gameCode)) throw bad(400, 'Choose a valid game code.')
  assertSkillOnlyGame({ gameCode, isSkillBased: body?.is_skill_based !== false })

  const grace = body?.disconnect_grace_seconds != null ? Number(body.disconnect_grace_seconds) : 60
  if (!Number.isInteger(grace) || grace < 15 || grace > 300) {
    throw bad(400, 'Disconnect grace window must be between 15 and 300 seconds.')
  }

  const competitionId = body?.competition_id ? String(body.competition_id).trim() : null
  if (competitionId && !UUID.test(competitionId)) throw bad(400, 'Invalid Stage competition ID.')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: catRows } = await client.query('SELECT * FROM stage_game_catalog WHERE game_code = $1', [gameCode])
    const cat = catRows[0]
    assertPlayableCatalogEntry(cat)

    let opponentId = null
    if (body?.opponent_id && UUID.test(String(body.opponent_id))) {
      opponentId = body.opponent_id
    } else if (typeof body?.opponent_username === 'string' && body.opponent_username.trim().length >= 3) {
      const cleanU = body.opponent_username.trim().replace(/^@/, '')
      const { rows: opp } = await client.query(
        'SELECT id FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
        [cleanU],
      )
      if (!opp.length) throw bad(404, 'Opponent user not found.')
      opponentId = opp[0].id
    }
    if (opponentId === userId) throw bad(400, 'Cannot create a match against yourself.')
    if (opponentId) await assertNoBlockBetween(client, userId, opponentId, 'Match blocked by private block setting.')

    const initialState = gameCode === 'chess' ? initialChessState() : initialDraughtsState()

    const { rows } = await client.query(
      `INSERT INTO stage_game_matches
        (competition_id, game_code, creator_id, white_player_id, black_player_id,
         status, state_json, turn_color, disconnect_grace_seconds, public_chat_enabled)
       VALUES ($1, $2, $3, $3, $4, 'waiting', $5::jsonb, 'w', $6, FALSE)
       RETURNING id, game_code, status`,
      [competitionId, gameCode, userId, opponentId, JSON.stringify(initialState), grace],
    )
    await client.query('COMMIT')
    return rows[0]
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function stageGameAction(userId, body) {
  await assertGamesInstalled()
  const matchId = String(body?.match_id || '').trim()
  if (!UUID.test(matchId)) throw bad(400, 'Invalid game match ID.')
  const action = String(body?.action || '')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM stage_game_matches WHERE id = $1 FOR UPDATE', [matchId])
    const match = rows[0]
    if (!match) throw bad(404, 'Game match not found.')

    if (action === 'game_join') {
      if (match.status !== 'waiting') throw bad(409, 'This match has already started or closed.')
      if (match.white_player_id === userId) throw bad(403, 'You are already seated as White in this match.')
      if (match.black_player_id && match.black_player_id !== userId) {
        throw bad(403, 'This challenge is reserved for an invited opponent.')
      }
      await assertNoBlockBetween(client, match.white_player_id, userId, 'Cannot join match due to a private block.')
      await client.query(
        `UPDATE stage_game_matches
         SET black_player_id = $2, status = 'active', started_at = NOW(), black_last_seen_at = NOW()
         WHERE id = $1`,
        [matchId, userId],
      )
      await client.query('COMMIT')
      return { ok: true, status: 'active' }
    }

    const playerColor =
      match.white_player_id === userId ? 'w' : match.black_player_id === userId ? 'b' : null
    if (!playerColor) throw bad(403, 'Only participants in this match can act.')
    const opponentId = playerColor === 'w' ? match.black_player_id : match.white_player_id

    if (action === 'game_cancel') {
      if (match.status !== 'waiting') throw bad(409, 'Only waiting challenges can be cancelled; resign an active match instead.')
      if (match.creator_id !== userId) throw bad(403, 'Only the match creator can cancel before start.')
      await client.query(
        `UPDATE stage_game_matches SET status = 'cancelled', result_reason = 'cancelled', ended_at = NOW() WHERE id = $1`,
        [matchId],
      )
      await client.query('COMMIT')
      return { ok: true, status: 'cancelled' }
    }

    if (action === 'game_heartbeat') {
      if (match.status !== 'active') {
        await client.query('COMMIT')
        return { ok: true, status: match.status }
      }
      const colSql = playerColor === 'w' ? 'white_last_seen_at = NOW()' : 'black_last_seen_at = NOW()'
      const clearDisconnect =
        match.disconnected_player_id === userId
          ? ', disconnected_player_id = NULL, disconnect_deadline_at = NULL'
          : ''
      await client.query(`UPDATE stage_game_matches SET ${colSql}${clearDisconnect} WHERE id = $1`, [matchId])
      await client.query('COMMIT')
      return { ok: true, reconnected: match.disconnected_player_id === userId }
    }

    if (action === 'game_disconnect') {
      if (match.status !== 'active') throw bad(409, 'Match is not active.')
      await client.query(
        `UPDATE stage_game_matches
         SET disconnected_player_id = $2,
             disconnect_deadline_at = COALESCE(disconnect_deadline_at, NOW() + make_interval(secs => disconnect_grace_seconds))
         WHERE id = $1`,
        [matchId, userId],
      )
      await client.query('COMMIT')
      return { ok: true, disconnected_player_id: userId }
    }

    if (action === 'game_report_disconnect') {
      if (match.status !== 'active') throw bad(409, 'Match is not active.')
      const lastSeen = playerColor === 'w' ? match.black_last_seen_at : match.white_last_seen_at
      const staleMs = lastSeen ? Date.now() - new Date(lastSeen).getTime() : 999_999
      if (staleMs < 15_000) {
        throw bad(409, 'Opponent was active within the last 15 seconds.')
      }
      const { rows: updated } = await client.query(
        `UPDATE stage_game_matches
         SET disconnected_player_id = $2,
             disconnect_deadline_at = COALESCE(disconnect_deadline_at, NOW() + make_interval(secs => disconnect_grace_seconds))
         WHERE id = $1
         RETURNING disconnect_deadline_at`,
        [matchId, opponentId],
      )
      await client.query('COMMIT')
      return { ok: true, disconnect_deadline_at: updated[0].disconnect_deadline_at }
    }

    if (action === 'game_claim_disconnect_forfeit') {
      if (match.status !== 'active') throw bad(409, 'Match is not active.')
      if (match.disconnected_player_id !== opponentId || !match.disconnect_deadline_at) {
        throw bad(409, 'Opponent is not currently in disconnect grace state.')
      }
      const { rows: expired } = await client.query(
        `SELECT (disconnect_deadline_at <= NOW()) AS expired FROM stage_game_matches WHERE id = $1`,
        [matchId],
      )
      if (!expired[0]?.expired) {
        throw bad(409, 'Disconnect grace window has not expired yet.')
      }
      await client.query(
        `UPDATE stage_game_matches
         SET status = 'forfeited', winner_id = $2, result_reason = 'disconnect_forfeit', ended_at = NOW()
         WHERE id = $1`,
        [matchId, userId],
      )
      if (await vaultSchemaInstalled(client)) {
        await awardStageAchievement(client, {
          userId,
          achievementCode: `game_${match.game_code}_winner`,
          title: `${match.game_code === 'chess' ? 'Chess' : 'Draughts'} Stage Winner`,
          category: 'game_challenge',
          tier: 'Silver',
          points: 120,
          awardMetadata: { match_id: matchId, game_code: match.game_code, result_reason: 'disconnect_forfeit', opponent_id: opponentId },
          sourceType: 'stage_game_match',
          sourceId: matchId,
          isWin: true,
          matchesDelta: 1,
        })
        await recordStageActivity(client, opponentId, { isWin: false, matchesDelta: 1 })
      }
      await client.query('COMMIT')
      return { ok: true, status: 'forfeited', winner_id: userId, result_reason: 'disconnect_forfeit' }
    }

    if (match.status !== 'active') throw bad(409, 'Match is not active.')

    if (action === 'game_resign') {
      await client.query(
        `UPDATE stage_game_matches
         SET status = 'forfeited', winner_id = $2, result_reason = 'resignation', ended_at = NOW()
         WHERE id = $1`,
        [matchId, opponentId],
      )
      if (await vaultSchemaInstalled(client)) {
        await awardStageAchievement(client, {
          userId: opponentId,
          achievementCode: `game_${match.game_code}_winner`,
          title: `${match.game_code === 'chess' ? 'Chess' : 'Draughts'} Stage Winner`,
          category: 'game_challenge',
          tier: 'Silver',
          points: 120,
          awardMetadata: { match_id: matchId, game_code: match.game_code, result_reason: 'resignation', opponent_id: userId },
          sourceType: 'stage_game_match',
          sourceId: matchId,
          isWin: true,
          matchesDelta: 1,
        })
        await recordStageActivity(client, userId, { isWin: false, matchesDelta: 1 })
      }
      await client.query('COMMIT')
      return { ok: true, status: 'forfeited', winner_id: opponentId, result_reason: 'resignation' }
    }

    if (action === 'game_offer_draw') {
      await client.query('UPDATE stage_game_matches SET draw_offered_by = $2 WHERE id = $1', [matchId, userId])
      await client.query('COMMIT')
      return { ok: true, draw_offered_by: userId }
    }

    if (action === 'game_accept_draw') {
      if (!match.draw_offered_by) throw bad(409, 'No draw offer is currently pending.')
      if (match.draw_offered_by === userId) throw bad(403, 'You cannot accept your own draw offer.')
      await client.query(
        `UPDATE stage_game_matches
         SET status = 'draw', winner_id = NULL, result_reason = 'mutual_agreement', draw_offered_by = NULL, ended_at = NOW()
         WHERE id = $1`,
        [matchId],
      )
      if (await vaultSchemaInstalled(client)) {
        await recordStageActivity(client, match.white_player_id, { isWin: false, matchesDelta: 1 })
        if (match.black_player_id) await recordStageActivity(client, match.black_player_id, { isWin: false, matchesDelta: 1 })
      }
      await client.query('COMMIT')
      return { ok: true, status: 'draw', result_reason: 'mutual_agreement' }
    }

    if (action === 'game_decline_draw') {
      await client.query('UPDATE stage_game_matches SET draw_offered_by = NULL WHERE id = $1', [matchId])
      await client.query('COMMIT')
      return { ok: true, draw_offered_by: null }
    }

    if (action === 'game_move') {
      if (match.turn_color !== playerColor) throw bad(409, 'Wait for your opponent to move.')
      if (Number(match.move_count) === 0) {
        await assertSponsoredChallengeReadyToStart(client, { gameMatchId: matchId })
      }
      const moveInput = { from: body.from, to: body.to, promotion: body.promotion }
      const result =
        match.game_code === 'chess'
          ? applyChessMove(match.state_json, moveInput)
          : match.game_code === 'draughts'
            ? applyDraughtsMove(match.state_json, moveInput)
            : { valid: false, error: 'Unsupported game engine.' }

      if (!result.valid) throw bad(400, result.error)

      const nextMoveNumber = Number(match.move_count) + 1
      const outcome = result.outcome
      const nextStatus = outcome ? outcome.status : 'active'
      const winnerId = outcome?.winnerColor
        ? outcome.winnerColor === 'w'
          ? match.white_player_id
          : match.black_player_id
        : null
      const resultReason = outcome ? outcome.reason : null
      const seenCol = playerColor === 'w' ? 'white_last_seen_at = NOW()' : 'black_last_seen_at = NOW()'

      await client.query(
        `INSERT INTO stage_game_moves (match_id, move_number, player_id, move_notation, move_payload, board_snapshot)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
        [
          matchId,
          nextMoveNumber,
          userId,
          result.notation,
          JSON.stringify(moveInput),
          JSON.stringify(result.nextState.board),
        ],
      )

      await client.query(
        `UPDATE stage_game_matches
         SET state_json = $2::jsonb,
             turn_color = $3,
             move_count = $4,
             status = $5,
             winner_id = $6,
             result_reason = $7,
             draw_offered_by = NULL,
             disconnected_player_id = CASE WHEN disconnected_player_id = $8 THEN NULL ELSE disconnected_player_id END,
             disconnect_deadline_at = CASE WHEN disconnected_player_id = $8 THEN NULL ELSE disconnect_deadline_at END,
             ended_at = CASE WHEN $5 IN ('completed','draw','forfeited') THEN NOW() ELSE ended_at END,
             ${seenCol}
         WHERE id = $1`,
        [
          matchId,
          JSON.stringify(result.nextState),
          result.nextState.turn,
          nextMoveNumber,
          nextStatus,
          winnerId,
          resultReason,
          userId,
        ],
      )

      if (outcome && (await vaultSchemaInstalled(client))) {
        if (winnerId) {
          const loserId = winnerId === match.white_player_id ? match.black_player_id : match.white_player_id
          await awardStageAchievement(client, {
            userId: winnerId,
            achievementCode: `game_${match.game_code}_winner`,
            title: `${match.game_code === 'chess' ? 'Chess' : 'Draughts'} Stage Winner`,
            category: 'game_challenge',
            tier: 'Gold',
            points: 150,
            awardMetadata: {
              match_id: matchId,
              game_code: match.game_code,
              result_reason: resultReason,
              move_count: nextMoveNumber,
              final_notation: result.notation,
            },
            sourceType: 'stage_game_match',
            sourceId: matchId,
            isWin: true,
            matchesDelta: 1,
          })
          if (loserId) await recordStageActivity(client, loserId, { isWin: false, matchesDelta: 1 })
        } else {
          await recordStageActivity(client, match.white_player_id, { isWin: false, matchesDelta: 1 })
          if (match.black_player_id) await recordStageActivity(client, match.black_player_id, { isWin: false, matchesDelta: 1 })
        }
      }

      await client.query('COMMIT')
      return {
        ok: true,
        move_number: nextMoveNumber,
        notation: result.notation,
        status: nextStatus,
        winner_id: winnerId,
        result_reason: resultReason,
        turn_color: result.nextState.turn,
      }
    }

    throw bad(400, 'Unknown Stage game action.')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function adminGameLicensingAction(adminId, body) {
  await assertGamesInstalled()
  const operation = String(body?.operation || '')
  const gameCode = String(body?.game_code || '').trim().toLowerCase()
  if (!GAME_CODE_RE.test(gameCode)) throw bad(400, 'Provide a valid game_code.')

  const client = await getClient()
  try {
    await client.query('BEGIN')

    if (operation === 'register_third_party') {
      const displayName = String(body?.display_name || '').trim()
      const providerName = String(body?.provider_name || '').trim()
      if (displayName.length < 2 || displayName.length > 80) throw bad(400, 'Display name must be 2–80 characters.')
      if (providerName.length < 2 || providerName.length > 100) throw bad(400, 'Provider name is required.')
      assertSkillOnlyGame({
        gameCode,
        displayName,
        category: body?.category || '',
        isSkillBased: body?.is_skill_based !== false,
      })
      const normalizedCode = gameCode.startsWith('third_party:') ? gameCode : `third_party:${gameCode}`

      const { rows } = await client.query(
        `INSERT INTO stage_game_catalog
          (game_code, display_name, scope_stage, is_first_party, is_skill_based, provider_name, license_status, enabled, spec_metadata)
         VALUES ($1, $2, 'third_party', FALSE, TRUE, $3, 'pending_verification', FALSE, $4::jsonb)
         ON CONFLICT (game_code) DO UPDATE
           SET display_name = EXCLUDED.display_name,
               provider_name = EXCLUDED.provider_name,
               updated_at = NOW()
         RETURNING *`,
        [normalizedCode, displayName, providerName, JSON.stringify({ provider_name: providerName })],
      )
      await client.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
         VALUES ($1, 'stage_game_register_third_party', 'stage_game', $2::jsonb)`,
        [adminId, JSON.stringify({ game_code: normalizedCode, provider_name: providerName })],
      )
      await client.query('COMMIT')
      return { ok: true, game: rows[0] }
    }

    const { rows: existing } = await client.query(
      'SELECT * FROM stage_game_catalog WHERE game_code = $1 FOR UPDATE',
      [gameCode],
    )
    const game = existing[0]
    if (!game) throw bad(404, 'Game not found in catalog.')

    if (operation === 'verify_license') {
      if (game.is_first_party) throw bad(400, 'First-party games do not use third-party commercial licensing.')
      const providerName = String(body?.provider_name || game.provider_name || '').trim()
      const licenseRef = String(body?.license_reference || '').trim()
      const termsHash = String(body?.license_terms_hash || '').trim() || null
      if (providerName.length < 2 || licenseRef.length < 4) {
        throw bad(400, 'Provider name and license reference (4+ chars) are required to verify licensing.')
      }
      const { rows: updated } = await client.query(
        `UPDATE stage_game_catalog
         SET provider_name = $2,
             license_status = 'verified',
             license_reference = $3,
             license_terms_hash = $4,
             license_verified_by = $5,
             license_verified_at = NOW(),
             updated_at = NOW()
         WHERE game_code = $1 RETURNING *`,
        [gameCode, providerName, licenseRef, termsHash, adminId],
      )
      await client.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
         VALUES ($1, 'stage_game_verify_license', 'stage_game', $2::jsonb)`,
        [adminId, JSON.stringify({ game_code: gameCode, provider_name: providerName, license_reference: licenseRef })],
      )
      await client.query('COMMIT')
      return { ok: true, game: updated[0] }
    }

    if (operation === 'enable_game') {
      if (game.scope_stage === 'structured_phase2') {
        throw bad(409, `${game.display_name} is still scoped for Phase 2 implementation.`)
      }
      if (game.scope_stage === 'third_party' && (game.license_status !== 'verified' || !game.license_verified_at || !game.license_reference)) {
        throw bad(403, 'Verify commercial and provider licensing before enabling a third-party game.')
      }
      const { rows: updated } = await client.query(
        `UPDATE stage_game_catalog SET enabled = TRUE, updated_at = NOW() WHERE game_code = $1 RETURNING *`,
        [gameCode],
      )
      await client.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
         VALUES ($1, 'stage_game_enable', 'stage_game', $2::jsonb)`,
        [adminId, JSON.stringify({ game_code: gameCode })],
      )
      await client.query('COMMIT')
      return { ok: true, game: updated[0] }
    }

    if (operation === 'revoke_license') {
      const { rows: updated } = await client.query(
        `UPDATE stage_game_catalog
         SET license_status = 'revoked', enabled = FALSE, updated_at = NOW()
         WHERE game_code = $1 RETURNING *`,
        [gameCode],
      )
      await client.query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
         VALUES ($1, 'stage_game_revoke_license', 'stage_game', $2::jsonb)`,
        [adminId, JSON.stringify({ game_code: gameCode })],
      )
      await client.query('COMMIT')
      return { ok: true, game: updated[0] }
    }

    throw bad(400, 'Unknown licensing operation.')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
