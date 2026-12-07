// Live Stage & Physical Stage competition rounds.
// Deliberately no wallet debits, stakes, payouts, gambling, or public chat.
import { query, getClient } from './db.js'
import { publicLiveMediaEndpoints } from './liveMedia.js'
import { isPlatformStream, expirePlatformStreams } from './platformLive.js'
import {
  MAX_STAGE_JUDGES,
  assertNoBlockBetween,
  computePhysicalStageLeaderboard,
  inviteToStage,
  isVerifiedUser,
  physicalStageInstalled,
  registerCameraFeed,
  respondStageInvite,
  setStageFocus,
  submitJudgeScore,
} from './physicalStage.js'
import { awardStageAchievement, recordStageActivity, vaultSchemaInstalled } from './stageVault.js'
import { assertSponsoredChallengeReadyToStart } from './stageSponsored.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })
const requiredId = (id) => {
  if (!UUID.test(String(id || ''))) throw bad(400, 'Invalid competition.')
  return id
}
async function checkInstall() {
  const { rows } = await query("SELECT to_regclass('stage_competitions') AS name")
  if (!rows[0]?.name) throw bad(503, 'Apply the Live Stage competitions migration in Admin first.')
}
function clean(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw bad(400, label + ' must be between 1 and ' + max + ' characters.')
  return value.trim()
}

export async function listStageCompetitions(userId = null) {
  await checkInstall()
  const hasPhysical = await physicalStageInstalled({ query })
  const physicalCols = hasPhysical
    ? `, COALESCE(c.stage_type, 'live') AS stage_type,
       COALESCE(c.invite_only, FALSE) AS invite_only,
       COALESCE(c.admin_oversight, FALSE) AS admin_oversight,
       (SELECT COUNT(*)::int FROM stage_competition_judges j WHERE j.competition_id = c.id AND j.status = 'active') AS judges_count`
    : `, 'live'::text AS stage_type, FALSE AS invite_only, FALSE AS admin_oversight, 0::int AS judges_count`

  const { rows } = await query(
    `SELECT c.id, c.host_id, c.title, c.category, c.description,
      c.max_contestants, c.status, c.created_at, c.started_at, c.ended_at,
      u.username AS host_username, u.full_name AS host_full_name,
      (SELECT COUNT(*)::int FROM stage_competition_entrants e WHERE e.competition_id = c.id) AS participants,
      (SELECT COUNT(*)::int FROM stage_competition_votes v WHERE v.competition_id = c.id) AS votes
      ${physicalCols}
     FROM stage_competitions c JOIN users u ON u.id = c.host_id
     WHERE c.status IN ('registration','live','completed')
     ORDER BY CASE c.status WHEN 'live' THEN 0 WHEN 'registration' THEN 1 ELSE 2 END,
       c.created_at DESC LIMIT 60`,
  )

  let myInvitations = []
  if (hasPhysical && UUID.test(String(userId || ''))) {
    const { rows: invites } = await query(
      `SELECT i.id, i.competition_id, i.invite_role, i.status, i.note, i.created_at,
         c.title AS competition_title, c.stage_type, c.status AS competition_status,
         inv.username AS invited_by_username
       FROM stage_competition_invitations i
       JOIN stage_competitions c ON c.id = i.competition_id
       JOIN users inv ON inv.id = i.invited_by
       WHERE i.invitee_id = $1 AND i.status = 'pending'
       ORDER BY i.created_at DESC LIMIT 20`,
      [userId],
    )
    myInvitations = invites
  }

  return { competitions: rows, my_invitations: myInvitations }
}

export async function ownCompetitionStreams(userId) {
  await checkInstall()
  await expirePlatformStreams()
  const { rows } = await query(
    `SELECT id, title, category, started_at FROM live_streams
     WHERE talent_id = $1 AND status = 'live' AND media_status = 'connected'
     ORDER BY started_at DESC LIMIT 6`,
    [userId],
  )
  return { streams: rows }
}

function buildStreamPlayback(row) {
  const platform = isPlatformStream({ stream_path: row.stream_path })
  return {
    media_mode: platform ? 'platform' : null,
    hls_url:
      row.stream_status === 'live' && row.media_status === 'connected'
        ? (platform ? null : row.cloudinary_stream_id ? row.cloudinary_hls_url : publicLiveMediaEndpoints(row.stream_path).hlsUrl) || null
        : null,
  }
}

export async function stageCompetition(userId, id) {
  await checkInstall()
  await expirePlatformStreams()
  requiredId(id)
  const hasPhysical = await physicalStageInstalled({ query })
  const { rows } = await query(
    `SELECT c.*, u.username AS host_username, u.full_name AS host_full_name
     FROM stage_competitions c
     JOIN users u ON u.id = c.host_id WHERE c.id = $1`,
    [id],
  )
  if (!rows.length) throw bad(404, 'Competition not found.')
  const contest = rows[0]

  const viewerVoteFilter = hasPhysical
    ? `, (SELECT COUNT(*)::int FROM stage_competition_votes v
         WHERE v.competition_id = e.competition_id AND v.talent_id = e.talent_id AND v.is_verified_viewer = TRUE) AS verified_votes`
    : `, 0::int AS verified_votes`

  const { rows: participants } = await query(
    `SELECT e.talent_id, e.stream_id, e.joined_at,
      u.username, u.full_name, u.avatar_url, u.role, u.company_suffix,
      s.title AS live_title, s.status AS stream_status,
      s.media_status, s.stream_path,
      to_jsonb(s)->>'cloudinary_stream_id' AS cloudinary_stream_id,
      to_jsonb(s)->>'cloudinary_hls_url' AS cloudinary_hls_url,
      (SELECT COUNT(*)::int FROM stage_competition_votes v
        WHERE v.competition_id = e.competition_id AND v.talent_id = e.talent_id) AS votes
      ${viewerVoteFilter}
     FROM stage_competition_entrants e
     JOIN users u ON u.id = e.talent_id JOIN live_streams s ON s.id = e.stream_id
     WHERE e.competition_id = $1
     ORDER BY votes DESC, e.joined_at ASC`,
    [id],
  )

  let entrants = participants.map(({ stream_path, cloudinary_stream_id, cloudinary_hls_url, ...row }) => ({
    ...buildStreamPlayback({ ...row, stream_path, cloudinary_stream_id, cloudinary_hls_url }),
    ...row,
  }))

  const { rows: voted } = userId
    ? await query(
        `SELECT talent_id FROM stage_competition_votes
         WHERE competition_id = $1 AND voter_id = $2`,
        [id, userId],
      )
    : { rows: [] }

  const { rows: actorRows } = userId
    ? await query('SELECT is_admin FROM users WHERE id = $1', [userId])
    : { rows: [] }
  const isAdmin = actorRows[0]?.is_admin === true

  let judges = []
  let invitations = []
  let myInvitations = []
  let cameras = []
  let isJudge = false
  let verifiedViewer = false

  if (hasPhysical) {
    const [{ rows: judgeRows }, { rows: scoreRows }, { rows: camRows }] = await Promise.all([
      query(
        `SELECT j.judge_id, j.status, j.created_at, u.username, u.full_name, u.avatar_url
         FROM stage_competition_judges j
         JOIN users u ON u.id = j.judge_id
         WHERE j.competition_id = $1 AND j.status = 'active'
         ORDER BY j.created_at ASC`,
        [id],
      ),
      query(
        `SELECT s.judge_id, s.talent_id, s.score, s.criteria_note, s.updated_at, u.username AS judge_username
         FROM stage_judge_scores s
         JOIN users u ON u.id = s.judge_id
         WHERE s.competition_id = $1`,
        [id],
      ),
      query(
        `SELECT f.id, f.competition_id, f.talent_id, f.stream_id, f.camera_label, f.camera_angle,
           f.is_primary, f.is_active, f.created_at,
           ls.status AS stream_status, ls.media_status, ls.stream_path,
           to_jsonb(ls)->>'cloudinary_stream_id' AS cloudinary_stream_id,
           to_jsonb(ls)->>'cloudinary_hls_url' AS cloudinary_hls_url
         FROM stage_camera_feeds f
         LEFT JOIN live_streams ls ON ls.id = f.stream_id
         WHERE f.competition_id = $1
         ORDER BY f.is_primary DESC, f.created_at ASC`,
        [id],
      ),
    ])

    judges = judgeRows
    isJudge = judges.some((j) => j.judge_id === userId)

    cameras = camRows.map(({ stream_path, cloudinary_stream_id, cloudinary_hls_url, ...cam }) => ({
      ...cam,
      ...(cam.stream_id
        ? buildStreamPlayback({
            stream_status: cam.stream_status,
            media_status: cam.media_status,
            stream_path,
            cloudinary_stream_id,
            cloudinary_hls_url,
          })
        : { media_mode: null, hls_url: null }),
    }))

    const camsByTalent = new Map()
    for (const cam of cameras) {
      const list = camsByTalent.get(cam.talent_id) || []
      list.push(cam)
      camsByTalent.set(cam.talent_id, list)
    }

    const verifiedMap = new Map(entrants.map((e) => [e.talent_id, Number(e.verified_votes || 0)]))
    if ((contest.stage_type || 'live') === 'physical' || scoreRows.length > 0) {
      entrants = computePhysicalStageLeaderboard({
        entrants: entrants.map((e) => ({ ...e, cameras: camsByTalent.get(e.talent_id) || [] })),
        judgeScores: scoreRows,
        verifiedVotesByTalent: verifiedMap,
      })
    } else {
      entrants = entrants.map((e) => ({ ...e, cameras: camsByTalent.get(e.talent_id) || [] }))
    }

    if (contest.host_id === userId || isAdmin) {
      const { rows: invRows } = await query(
        `SELECT i.id, i.invitee_id, i.invite_role, i.status, i.note, i.responded_at, i.created_at,
           u.username AS invitee_username, u.full_name AS invitee_full_name
         FROM stage_competition_invitations i
         JOIN users u ON u.id = i.invitee_id
         WHERE i.competition_id = $1
         ORDER BY i.created_at DESC LIMIT 40`,
        [id],
      )
      invitations = invRows
    }
    if (userId) {
      const [{ rows: mine }, isVer] = await Promise.all([
        query(
          `SELECT id, invite_role, status, note, created_at
           FROM stage_competition_invitations
           WHERE competition_id = $1 AND invitee_id = $2`,
          [id, userId],
        ),
        isVerifiedUser({ query }, userId),
      ])
      myInvitations = mine
      verifiedViewer = isVer
    }
  }

  return {
    competition: {
      ...contest,
      stage_type: contest.stage_type || 'live',
      invite_only: Boolean(contest.invite_only),
      admin_oversight: Boolean(contest.admin_oversight),
    },
    entrants,
    cameras,
    judges,
    invitations,
    my_invitations: myInvitations,
    voted_for: voted[0]?.talent_id || null,
    is_host: contest.host_id === userId,
    is_entrant: entrants.some((entry) => entry.talent_id === userId),
    is_judge: isJudge,
    is_admin: isAdmin,
    is_verified_viewer: verifiedViewer,
    public_chat_enabled: false,
    scoring_model:
      (contest.stage_type || 'live') === 'physical'
        ? {
            judge_weight_pct: 70,
            verified_viewer_weight_pct: 30,
            max_judges: MAX_STAGE_JUDGES,
            active_judges: judges.length,
            admin_oversight: Boolean(contest.admin_oversight),
            start_eligible: judges.length >= MAX_STAGE_JUDGES || Boolean(contest.admin_oversight),
          }
        : null,
  }
}

export async function createStageCompetition(userId, body) {
  await checkInstall()
  const title = clean(body.title, 120, 'Title')
  if (title.length < 5) throw bad(400, 'The title must contain at least five characters.')
  const category = clean(body.category, 80, 'Category')
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  if (description.length > 500) throw bad(400, 'Description must be at most 500 characters.')
  const max = Number(body.max_contestants || 4)
  if (!Number.isInteger(max) || max < 2 || max > 6) throw bad(400, 'Choose 2–6 contestants.')
  const stageType = body.stage_type === 'physical' ? 'physical' : 'live'
  const inviteOnly = body.invite_only === true

  const { rows: auth } = await query('SELECT role FROM users WHERE id = $1', [userId])
  if (!['talent', 'dual'].includes(auth[0]?.role))
    throw bad(403, 'Only Talent accounts may host a Stage competition.')
  const { rows: limit } = await query(
    `SELECT COUNT(*)::int AS n FROM stage_competitions
     WHERE host_id = $1 AND created_at > NOW() - INTERVAL '1 day'`,
    [userId],
  )
  if (limit[0].n >= 3) throw bad(429, 'You can host up to three Stage competitions per day.')

  const hasPhysical = await physicalStageInstalled({ query })
  if ((stageType === 'physical' || inviteOnly) && !hasPhysical) {
    throw bad(503, 'Apply the Physical Stage migration in Admin before creating a Physical Stage.')
  }

  const { rows } = hasPhysical
    ? await query(
        `INSERT INTO stage_competitions
          (host_id, title, category, description, max_contestants, stage_type, invite_only)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [userId, title, category, description, max, stageType, inviteOnly],
      )
    : await query(
        `INSERT INTO stage_competitions(host_id, title, category, description, max_contestants)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [userId, title, category, description, max],
      )
  return { id: rows[0].id }
}

const PHYSICAL_ONLY_ACTIONS = new Set([
  'stage_invite',
  'stage_respond_invite',
  'stage_register_camera',
  'stage_focus',
  'stage_judge_score',
])

export async function stageCompetitionAction(userId, body) {
  await checkInstall()
  await expirePlatformStreams()
  const id = requiredId(body.competition_id)
  const client = await getClient()
  try {
    await client.query('BEGIN')
    const hasPhysical = await physicalStageInstalled(client)
    const action = body.action
    if (PHYSICAL_ONLY_ACTIONS.has(action) && !hasPhysical) {
      throw bad(503, 'Apply the Physical Stage migration in Admin first.')
    }

    const { rows: competitions } = await client.query(
      'SELECT * FROM stage_competitions WHERE id = $1 FOR UPDATE',
      [id],
    )
    if (!competitions.length) throw bad(404, 'Competition not found.')
    const comp = competitions[0]
    const { rows: actorRows } = await client.query(
      'SELECT role, is_admin FROM users WHERE id = $1',
      [userId],
    )
    const actor = actorRows[0]
    if (!actor) throw bad(401, 'Account not found.')

    if (action === 'stage_invite') {
      const result = await inviteToStage(client, comp, userId, actor.is_admin === true, body)
      await client.query('COMMIT')
      return result
    }
    if (action === 'stage_respond_invite') {
      const result = await respondStageInvite(client, comp, userId, body)
      await client.query('COMMIT')
      return result
    }
    if (action === 'stage_register_camera') {
      const result = await registerCameraFeed(client, comp, userId, actor.is_admin === true, body)
      await client.query('COMMIT')
      return result
    }
    if (action === 'stage_focus') {
      const result = await setStageFocus(client, comp, userId, actor.is_admin === true, body)
      await client.query('COMMIT')
      return result
    }
    if (action === 'stage_judge_score') {
      const result = await submitJudgeScore(client, comp, userId, body)
      await client.query('COMMIT')
      return result
    }

    if (action === 'stage_join') {
      if (comp.status !== 'registration') throw bad(409, 'Registration has closed.')
      if (comp.host_id === userId) throw bad(403, 'The event host cannot enter their own competition.')
      await assertNoBlockBetween(client, comp.host_id, userId, 'Cannot join a competition hosted by a blocked user.')

      const { rows: role } = await client.query('SELECT role FROM users WHERE id = $1 FOR UPDATE', [userId])
      if (!['talent', 'dual'].includes(role[0]?.role)) throw bad(403, 'Only Talent accounts may compete.')

      if (hasPhysical) {
        const { rows: asJudge } = await client.query(
          `SELECT 1 FROM stage_competition_judges WHERE competition_id = $1 AND judge_id = $2 AND status = 'active'`,
          [id, userId],
        )
        if (asJudge.length) throw bad(403, 'Appointed judges cannot also enter as contestants.')
        if (comp.invite_only) {
          const { rows: acceptedInvite } = await client.query(
            `SELECT 1 FROM stage_competition_invitations
             WHERE competition_id = $1 AND invitee_id = $2 AND invite_role = 'entrant' AND status = 'accepted'`,
            [id, userId],
          )
          if (!acceptedInvite.length) {
            throw bad(403, 'This Stage requires an accepted invitation before joining.')
          }
        }
      }

      const streamId = requiredId(body.stream_id)
      const { rows: streams } = await client.query(
        `SELECT id FROM live_streams
         WHERE id = $1 AND talent_id = $2 AND status = 'live' AND media_status = 'connected'
         FOR SHARE`,
        [streamId, userId],
      )
      if (!streams.length) throw bad(409, 'Start a public Live stream before entering a Stage competition.')
      const { rows: count } = await client.query(
        `SELECT COUNT(*)::int AS n FROM stage_competition_entrants WHERE competition_id = $1`,
        [id],
      )
      if (count[0].n >= comp.max_contestants) throw bad(409, 'This competition is full.')
      const { rows: other } = await client.query(
        `SELECT 1 FROM stage_competition_entrants e
         JOIN stage_competitions c ON c.id = e.competition_id
         WHERE e.talent_id = $1 AND c.status IN ('registration','live')
           AND e.competition_id <> $2 LIMIT 1`,
        [userId, id],
      )
      if (other.length) throw bad(409, 'You are already entered in another open competition.')
      const { rowCount } = await client.query(
        `INSERT INTO stage_competition_entrants (competition_id, talent_id, stream_id)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [id, userId, streamId],
      )
      if (!rowCount) throw bad(409, 'Already registered for this Stage competition.')
      if (hasPhysical) {
        await client.query(
          `INSERT INTO stage_camera_feeds
            (competition_id, talent_id, stream_id, camera_label, camera_angle, is_primary, is_active)
           VALUES ($1, $2, $3, 'Main Stage Camera', 'main', TRUE, TRUE)`,
          [id, userId, streamId],
        )
      }
    } else if (action === 'stage_vote') {
      if (comp.status !== 'live') throw bad(409, 'Voting is open only while the competition is live.')
      const talentId = requiredId(body.talent_id)
      if (comp.host_id === userId) throw bad(403, 'Hosts cannot vote in competitions they administer.')
      const { rows: own } = await client.query(
        'SELECT 1 FROM stage_competition_entrants WHERE competition_id = $1 AND talent_id = $2',
        [id, userId],
      )
      if (own.length) throw bad(403, 'Contestants cannot vote in their own competition.')
      if (hasPhysical) {
        const { rows: asJudge } = await client.query(
          `SELECT 1 FROM stage_competition_judges WHERE competition_id = $1 AND judge_id = $2 AND status = 'active'`,
          [id, userId],
        )
        if (asJudge.length) throw bad(403, 'Appointed judges submit judge scores rather than viewer votes.')
      }
      await assertNoBlockBetween(client, userId, talentId, 'Voting is unavailable due to a private block.')
      const { rows: entrants } = await client.query(
        `SELECT 1 FROM stage_competition_entrants e
         JOIN live_streams s ON s.id = e.stream_id
         WHERE e.competition_id = $1 AND e.talent_id = $2
           AND s.status = 'live' AND s.media_status = 'connected'`,
        [id, talentId],
      )
      if (!entrants.length) throw bad(409, 'This contestant is not streaming right now.')

      if (hasPhysical) {
        const verifiedViewer = await isVerifiedUser(client, userId)
        if ((comp.stage_type || 'live') === 'physical' && !verifiedViewer) {
          throw bad(403, 'Only verified viewers can vote in Physical Stage competitions.')
        }
        const { rowCount } = await client.query(
          `INSERT INTO stage_competition_votes (competition_id, voter_id, talent_id, is_verified_viewer)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [id, userId, talentId, verifiedViewer],
        )
        if (!rowCount) throw bad(409, 'You have already voted in this competition.')
      } else {
        const { rowCount } = await client.query(
          `INSERT INTO stage_competition_votes (competition_id, voter_id, talent_id)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [id, userId, talentId],
        )
        if (!rowCount) throw bad(409, 'You have already voted in this competition.')
      }
    } else if (['stage_start', 'stage_complete', 'stage_cancel'].includes(action)) {
      const canOversightManage = hasPhysical && actor.is_admin === true && comp.admin_oversight === true
      if (comp.host_id !== userId && !canOversightManage) {
        throw bad(403, 'Only the host can manage this competition.')
      }
      if (action === 'stage_start') {
        if (comp.status !== 'registration') throw bad(409, 'This competition has already started or ended.')
        const { rows: active } = await client.query(
          `SELECT COUNT(*)::int AS n
           FROM stage_competition_entrants e JOIN live_streams s ON s.id = e.stream_id
           WHERE e.competition_id = $1 AND s.status = 'live' AND s.media_status = 'connected'`,
          [id],
        )
        if (active[0].n < 2)
          throw bad(409, 'At least two contestants must be streaming before the competition can start.')

        if (hasPhysical && (comp.stage_type || 'live') === 'physical') {
          const { rows: judgeRows } = await client.query(
            `SELECT COUNT(*)::int AS n FROM stage_competition_judges
             WHERE competition_id = $1 AND status = 'active'`,
            [id],
          )
          if (Number(judgeRows[0].n) < MAX_STAGE_JUDGES && !comp.admin_oversight) {
            throw bad(
              409,
              `Physical Stage requires ${MAX_STAGE_JUDGES} eligible judges or Admin oversight before starting.`,
            )
          }
        }
        await assertSponsoredChallengeReadyToStart(client, { competitionId: id })
        await client.query("UPDATE stage_competitions SET status = 'live', started_at = NOW() WHERE id = $1", [id])
      } else {
        if (action === 'stage_complete' && comp.status !== 'live')
          throw bad(409, 'Only a live competition can be completed.')
        if (action === 'stage_cancel' && !['live', 'registration'].includes(comp.status))
          throw bad(409, 'This competition is already closed.')
        await client.query(
          'UPDATE stage_competitions SET status = $2, ended_at = NOW() WHERE id = $1',
          [id, action === 'stage_complete' ? 'completed' : 'cancelled'],
        )
        if (action === 'stage_complete' && (await vaultSchemaInstalled(client))) {
          const { rows: entRows } = await client.query(
            `SELECT e.talent_id, COUNT(DISTINCT v.voter_id)::int AS votes,
                    ${hasPhysical ? "COUNT(DISTINCT v.voter_id) FILTER (WHERE v.is_verified_viewer = TRUE)::int" : '0::int'} AS verified_votes
             FROM stage_competition_entrants e
             LEFT JOIN stage_competition_votes v ON v.competition_id = e.competition_id AND v.talent_id = e.talent_id
             WHERE e.competition_id = $1 GROUP BY e.talent_id ORDER BY votes DESC`,
            [id],
          )
          let ranked = entRows
          if (hasPhysical && (comp.stage_type || 'live') === 'physical') {
            const { rows: scoreRows } = await client.query(
              `SELECT talent_id, judge_id, score FROM stage_judge_scores WHERE competition_id = $1`,
              [id],
            )
            const vMap = new Map(entRows.map((e) => [e.talent_id, Number(e.verified_votes || 0)]))
            ranked = computePhysicalStageLeaderboard({ entrants: entRows, judgeScores: scoreRows, verifiedVotesByTalent: vMap })
          }
          const winner = ranked[0]
          for (const e of ranked) {
            if (winner && e.talent_id === winner.talent_id) {
              await awardStageAchievement(client, {
                userId: winner.talent_id,
                achievementCode: (comp.stage_type || 'live') === 'physical' ? 'stage_physical_winner' : 'stage_live_winner',
                title: `${comp.title} — Winner`,
                category: (comp.stage_type || 'live') === 'physical' ? 'stage_physical' : 'stage_live',
                tier: 'Gold',
                points: 250,
                awardMetadata: {
                  competition_id: id,
                  competition_title: comp.title,
                  stage_type: comp.stage_type || 'live',
                  final_score: winner.final_score ?? null,
                  votes: Number(winner.votes || 0),
                },
                sourceType: 'stage_competition',
                sourceId: id,
                isWin: true,
                matchesDelta: 1,
              })
            } else {
              await recordStageActivity(client, e.talent_id, { isWin: false, matchesDelta: 1 })
            }
          }
        }
      }
    } else throw bad(400, 'Unknown Stage action.')

    await client.query('COMMIT')
    return { ok: true }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function adminStageOversight(adminId, body) {
  await checkInstall()
  const compId = requiredId(body?.competition_id)
  const operation = String(body?.operation || '')
  if (!['enable_oversight', 'disable_oversight', 'appoint_judge', 'remove_judge', 'set_focus', 'force_complete', 'force_cancel'].includes(operation)) {
    throw bad(400, 'Unknown Stage oversight operation.')
  }

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const hasPhysical = await physicalStageInstalled(client)
    if (!hasPhysical) throw bad(503, 'Apply the Physical Stage migration in Admin first.')

    const { rows: comps } = await client.query('SELECT * FROM stage_competitions WHERE id = $1 FOR UPDATE', [compId])
    const comp = comps[0]
    if (!comp) throw bad(404, 'Competition not found.')

    let metadata = { operation }

    if (operation === 'enable_oversight' || operation === 'disable_oversight') {
      const enabled = operation === 'enable_oversight'
      await client.query(
        `UPDATE stage_competitions
         SET admin_oversight = $2, admin_oversight_by = $3, admin_oversight_at = NOW()
         WHERE id = $1`,
        [compId, enabled, adminId],
      )
      metadata.admin_oversight = enabled
    } else if (operation === 'appoint_judge') {
      const judgeId = requiredId(body.judge_id)
      if (judgeId === comp.host_id) throw bad(403, 'Host cannot serve as judge.')
      const verified = await isVerifiedUser(client, judgeId)
      if (!verified) throw bad(403, 'Judge must be a verified ChombuTar account.')
      const { rows: asEntrant } = await client.query(
        `SELECT 1 FROM stage_competition_entrants WHERE competition_id = $1 AND talent_id = $2`,
        [compId, judgeId],
      )
      if (asEntrant.length) throw bad(409, 'Contestants cannot serve as judges.')
      const { rows: activeJudges } = await client.query(
        `SELECT COUNT(*)::int AS n FROM stage_competition_judges
         WHERE competition_id = $1 AND status = 'active' AND judge_id <> $2`,
        [compId, judgeId],
      )
      if (Number(activeJudges[0].n) >= MAX_STAGE_JUDGES) {
        throw bad(409, `Maximum ${MAX_STAGE_JUDGES} judges already seated.`)
      }
      await client.query(
        `INSERT INTO stage_competition_judges (competition_id, judge_id, appointed_by, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT (competition_id, judge_id) DO UPDATE SET status = 'active', appointed_by = EXCLUDED.appointed_by`,
        [compId, judgeId, adminId],
      )
      metadata.judge_id = judgeId
    } else if (operation === 'remove_judge') {
      const judgeId = requiredId(body.judge_id)
      await client.query(
        `UPDATE stage_competition_judges SET status = 'removed' WHERE competition_id = $1 AND judge_id = $2`,
        [compId, judgeId],
      )
      metadata.judge_id = judgeId
    } else if (operation === 'set_focus') {
      const res = await setStageFocus(client, { ...comp, admin_oversight: true }, adminId, true, body)
      metadata = { ...metadata, ...res }
    } else if (operation === 'force_complete' || operation === 'force_cancel') {
      if (!['registration', 'live'].includes(comp.status)) {
        throw bad(409, 'This competition is already closed.')
      }
      const next = operation === 'force_complete' ? 'completed' : 'cancelled'
      await client.query('UPDATE stage_competitions SET status = $2, ended_at = NOW() WHERE id = $1', [compId, next])
      metadata.status = next
    }

    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
       VALUES ($1, 'stage_admin_oversight', 'stage_competition', $2, $3::jsonb)`,
      [adminId, compId, JSON.stringify(metadata)],
    )
    await client.query('COMMIT')
    return { ok: true, ...metadata }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
