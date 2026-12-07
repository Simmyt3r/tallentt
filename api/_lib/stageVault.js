// Task 14: Lifetime Work Pass achievements, private-by-control 3D My Vault room,
// permanent award metadata, and Hall of Fame ranking with 90-day inactivity pruning.
import { query, getClient } from './db.js'
import { assertNoBlockBetween } from './physicalStage.js'
import { workPassTier } from '../../shared/workPass.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })

const VALID_VISIBILITIES = new Set(['private', 'associates', 'public'])
const VALID_THEMES = new Set(['obsidian', 'ivory', 'cobalt'])
const VALID_CATEGORIES = new Set(['stage_physical', 'stage_live', 'game_challenge', 'work_pass', 'sponsored_stage'])
const VALID_TIERS = new Set(['Bronze', 'Silver', 'Gold', 'Diamond'])

export async function vaultSchemaInstalled(db = { query }) {
  const { rows } = await db.query(`SELECT
    to_regclass('work_pass_achievements') IS NOT NULL AS ach,
    to_regclass('vault_privacy_settings') IS NOT NULL AS priv,
    to_regclass('hall_of_fame_participants') IS NOT NULL AS hof`)
  const r = rows[0] || {}
  return Boolean(r.ach && r.priv && r.hof)
}

async function assertVaultInstalled(db = { query }) {
  if (!(await vaultSchemaInstalled(db))) {
    throw bad(503, 'Apply the Achievements & Vault migration in Admin first.')
  }
}

export async function recordStageActivity(db, userId, { isWin = false, matchesDelta = 0 } = {}) {
  if (!UUID.test(String(userId || ''))) return
  if (!(await vaultSchemaInstalled(db))) return
  const { rows: stats } = await db.query(
    `SELECT COALESCE(SUM(points), 0)::int AS pts, COUNT(*)::int AS ach_count
     FROM work_pass_achievements WHERE user_id = $1`,
    [userId],
  )
  const pts = Number(stats[0]?.pts || 0)
  const achCount = Number(stats[0]?.ach_count || 0)
  const winInc = isWin ? 1 : 0
  const matchInc = Math.max(0, Number(matchesDelta || 0))
  await db.query(
    `INSERT INTO hall_of_fame_participants
       (user_id, total_points, wins_count, matches_count, achievements_count,
        last_stage_activity_at, in_hall_of_fame, removed_reason, removed_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW(), TRUE, NULL, NULL, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       total_points = GREATEST(hall_of_fame_participants.total_points, EXCLUDED.total_points),
       wins_count = hall_of_fame_participants.wins_count + $3,
       matches_count = hall_of_fame_participants.matches_count + $4,
       achievements_count = EXCLUDED.achievements_count,
       last_stage_activity_at = NOW(),
       in_hall_of_fame = TRUE,
       removed_reason = NULL,
       removed_at = NULL,
       updated_at = NOW()`,
    [userId, pts, winInc, matchInc, achCount],
  )
}

export async function awardStageAchievement(
  db,
  {
    userId,
    achievementCode,
    title,
    category,
    tier = 'Gold',
    points = 100,
    awardMetadata = {},
    sourceType,
    sourceId = null,
    isWin = true,
    matchesDelta = 1,
  },
) {
  if (!(await vaultSchemaInstalled(db))) return null
  if (!UUID.test(String(userId || ''))) throw bad(400, 'Invalid achievement recipient.')
  const cleanCode = String(achievementCode || '').trim().slice(0, 64)
  const cleanTitle = String(title || '').trim().slice(0, 120)
  const cleanSourceType = String(sourceType || '').trim().slice(0, 48)
  if (!cleanCode || !cleanTitle || !cleanSourceType) throw bad(400, 'Incomplete achievement metadata.')
  if (!VALID_CATEGORIES.has(category)) throw bad(400, 'Invalid achievement category.')
  if (!VALID_TIERS.has(tier)) throw bad(400, 'Invalid achievement tier.')
  const cleanPoints = Math.max(1, Math.round(Number(points || 100)))

  // Lock in immutable context inside award_metadata
  const normalizedMeta = {
    ...(awardMetadata && typeof awardMetadata === 'object' ? awardMetadata : {}),
    permanent: true,
    recorded_at: new Date().toISOString(),
  }

  const { rows: inserted } = await db.query(
    `INSERT INTO work_pass_achievements
       (user_id, achievement_code, title, category, tier, points, award_metadata, source_type, source_id, is_permanent)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, TRUE)
     ON CONFLICT (user_id, achievement_code, source_id) DO NOTHING
     RETURNING *`,
    [
      userId,
      cleanCode,
      cleanTitle,
      category,
      tier,
      cleanPoints,
      JSON.stringify(normalizedMeta),
      cleanSourceType,
      sourceId || null,
    ],
  )

  await recordStageActivity(db, userId, { isWin, matchesDelta })
  return inserted[0] || null
}

export async function pruneInactiveHallOfFame(db = { query }) {
  if (!(await vaultSchemaInstalled(db))) return { pruned_count: 0 }
  const { rows } = await db.query(
    `UPDATE hall_of_fame_participants
     SET in_hall_of_fame = FALSE,
         removed_reason = 'inactive_90_days',
         removed_at = NOW(),
         updated_at = NOW()
     WHERE in_hall_of_fame = TRUE
       AND last_stage_activity_at < NOW() - INTERVAL '90 days'
     RETURNING user_id`,
  )
  return { pruned_count: rows.length }
}

async function isAssociateOf(db, userA, userB) {
  const { rows: reg } = await db.query("SELECT to_regclass('associate_links') AS tbl")
  if (!reg[0]?.tbl) return false
  const [low, high] = String(userA) < String(userB) ? [userA, userB] : [userB, userA]
  const { rows } = await db.query(
    `SELECT 1 FROM associate_links
     WHERE status = 'accepted' AND member_low = $1 AND member_high = $2
     LIMIT 1`,
    [low, high],
  )
  return rows.length > 0
}

export async function getVaultRoom(viewerId, targetUsername = null) {
  await assertVaultInstalled()

  let ownerRow
  if (targetUsername) {
    const clean = String(targetUsername).trim().replace(/^[@^]/, '')
    const { rows } = await query(
      `SELECT id, username, full_name, role, avatar_url, headline
       FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
      [clean],
    )
    ownerRow = rows[0]
  } else {
    const { rows } = await query(
      `SELECT id, username, full_name, role, avatar_url, headline
       FROM users WHERE id = $1 LIMIT 1`,
      [viewerId],
    )
    ownerRow = rows[0]
  }
  if (!ownerRow) throw bad(404, 'Vault owner not found.')

  const isOwner = Boolean(viewerId && ownerRow.id === viewerId)
  const { rows: privRows } = await query(
    `SELECT visibility, allow_3d_inspection, show_on_hall_of_fame, room_theme, updated_at
     FROM vault_privacy_settings WHERE user_id = $1`,
    [ownerRow.id],
  )
  const privacy = privRows[0] || {
    visibility: 'private',
    allow_3d_inspection: true,
    show_on_hall_of_fame: true,
    room_theme: 'obsidian',
    updated_at: null,
  }

  if (!isOwner) {
    await assertNoBlockBetween({ query }, ownerRow.id, viewerId, 'Vault access is restricted.')
    if (privacy.visibility === 'private') {
      throw bad(403, 'This My Vault room is set to Private by its owner.')
    }
    if (privacy.visibility === 'associates') {
      const associated = await isAssociateOf({ query }, ownerRow.id, viewerId)
      if (!associated) {
        throw bad(403, 'This My Vault room is restricted to accepted Associates.')
      }
    }
  }

  await pruneInactiveHallOfFame()

  const [{ rows: achievements }, { rows: hofRows }, { rows: dealsCount }] = await Promise.all([
    query(
      `SELECT id, achievement_code, title, category, tier, points, award_metadata,
              source_type, source_id, is_permanent, awarded_at
       FROM work_pass_achievements
       WHERE user_id = $1
       ORDER BY awarded_at DESC`,
      [ownerRow.id],
    ),
    query(
      `SELECT total_points, wins_count, matches_count, achievements_count,
              last_stage_activity_at, in_hall_of_fame, removed_reason, removed_at
       FROM hall_of_fame_participants
       WHERE user_id = $1`,
      [ownerRow.id],
    ),
    query(
      `SELECT COUNT(*) FILTER (WHERE status = 'released')::int AS completed_jobs
       FROM escrows WHERE talent_id = $1 OR client_id = $1`,
      [ownerRow.id],
    ),
  ])

  const hof = hofRows[0] || null
  const totalPoints = achievements.reduce((sum, a) => sum + Number(a.points || 0), 0)
  const completedJobs = Number(dealsCount[0]?.completed_jobs || 0)

  return {
    owner: {
      id: ownerRow.id,
      username: ownerRow.username,
      full_name: ownerRow.full_name,
      role: ownerRow.role,
      avatar_url: ownerRow.avatar_url,
      headline: ownerRow.headline,
      work_pass_tier: workPassTier(completedJobs, totalPoints),
    },
    is_owner: isOwner,
    privacy,
    stats: {
      total_points: totalPoints,
      achievements_count: achievements.length,
      wins_count: Number(hof?.wins_count || 0),
      matches_count: Number(hof?.matches_count || 0),
      in_hall_of_fame: Boolean(hof?.in_hall_of_fame),
      removed_reason: hof?.removed_reason || null,
      last_stage_activity_at: hof?.last_stage_activity_at || null,
    },
    achievements,
  }
}

export async function updateVaultPrivacy(userId, body) {
  await assertVaultInstalled()
  const visibility = String(body?.visibility || 'private').trim().toLowerCase()
  if (!VALID_VISIBILITIES.has(visibility)) {
    throw bad(400, 'Vault visibility must be private, associates, or public.')
  }
  const roomTheme = String(body?.room_theme || 'obsidian').trim().toLowerCase()
  if (!VALID_THEMES.has(roomTheme)) {
    throw bad(400, 'Vault 3D room theme must be obsidian, ivory, or cobalt.')
  }
  const allow3d = body?.allow_3d_inspection !== false
  const showHof = body?.show_on_hall_of_fame !== false

  const { rows } = await query(
    `INSERT INTO vault_privacy_settings
       (user_id, visibility, allow_3d_inspection, show_on_hall_of_fame, room_theme, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       visibility = EXCLUDED.visibility,
       allow_3d_inspection = EXCLUDED.allow_3d_inspection,
       show_on_hall_of_fame = EXCLUDED.show_on_hall_of_fame,
       room_theme = EXCLUDED.room_theme,
       updated_at = NOW()
     RETURNING visibility, allow_3d_inspection, show_on_hall_of_fame, room_theme, updated_at`,
    [userId, visibility, allow3d, showHof, roomTheme],
  )
  return { ok: true, privacy: rows[0] }
}

export async function getHallOfFameRanking(viewerId = null) {
  await assertVaultInstalled()
  const { pruned_count } = await pruneInactiveHallOfFame()

  const [{ rows: rankings }, { rows: removedCountRows }, { rows: viewerRows }] = await Promise.all([
    query(
      `SELECT h.user_id, h.total_points, h.wins_count, h.matches_count, h.achievements_count,
              h.last_stage_activity_at,
              u.username, u.full_name, u.avatar_url,
              COALESCE(vp.visibility, 'private') AS vault_visibility
       FROM hall_of_fame_participants h
       JOIN users u ON u.id = h.user_id
       LEFT JOIN vault_privacy_settings vp ON vp.user_id = h.user_id
       WHERE h.in_hall_of_fame = TRUE
         AND h.last_stage_activity_at >= NOW() - INTERVAL '90 days'
         AND COALESCE(vp.show_on_hall_of_fame, TRUE) = TRUE
       ORDER BY h.total_points DESC, h.wins_count DESC, h.achievements_count DESC, h.last_stage_activity_at DESC
       LIMIT 50`,
    ),
    query(
      `SELECT COUNT(*)::int AS n FROM hall_of_fame_participants
       WHERE in_hall_of_fame = FALSE AND removed_reason = 'inactive_90_days'`,
    ),
    viewerId
      ? query(
          `SELECT total_points, wins_count, achievements_count, in_hall_of_fame, removed_reason, removed_at, last_stage_activity_at
           FROM hall_of_fame_participants WHERE user_id = $1`,
          [viewerId],
        )
      : Promise.resolve({ rows: [] }),
  ])

  return {
    inactivity_window_days: 90,
    pruned_on_read: pruned_count,
    inactive_removed_count: Number(removedCountRows[0]?.n || 0),
    rankings: rankings.map((row, idx) => ({
      rank: idx + 1,
      ...row,
      vault_accessible: row.user_id === viewerId || row.vault_visibility === 'public',
    })),
    my_status: viewerRows[0] || null,
  }
}

export async function adminAwardAchievement(adminId, body) {
  await assertVaultInstalled()
  const userId = String(body?.user_id || '').trim()
  if (!UUID.test(userId)) throw bad(400, 'Valid user_id is required.')
  const client = await getClient()
  try {
    await client.query('BEGIN')
    const achievement = await awardStageAchievement(client, {
      userId,
      achievementCode: body.achievement_code,
      title: body.title,
      category: body.category || 'work_pass',
      tier: body.tier || 'Gold',
      points: body.points || 100,
      awardMetadata: body.award_metadata || { issued_by_admin: adminId },
      sourceType: body.source_type || 'admin_award',
      sourceId: UUID.test(String(body?.source_id || '')) ? body.source_id : null,
      isWin: body.is_win === true,
      matchesDelta: 0,
    })
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
       VALUES ($1, 'work_pass_achievement_awarded', 'user', $2, $3::jsonb)`,
      [adminId, userId, JSON.stringify({ achievement_code: body.achievement_code, title: body.title })],
    )
    await client.query('COMMIT')
    return { ok: true, achievement }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
