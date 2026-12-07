// Physical Stage helpers: invitations, multi-camera feeds, participant focus,
// 3 eligible judges / admin oversight, and 70% judge + 30% verified viewer scoring.
// Deliberately no public chat.

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })
const CAMERA_ANGLES = new Set(['main', 'wide', 'closeup', 'overhead', 'instrument', 'backstage'])

export const JUDGE_WEIGHT = 0.7
export const VIEWER_WEIGHT = 0.3
export const MAX_STAGE_JUDGES = 3
export const MAX_CAMERAS_PER_ENTRANT = 4

export async function physicalStageInstalled(db) {
  const { rows } = await db.query(`SELECT
    to_regclass('stage_competition_invitations') IS NOT NULL AS invites,
    to_regclass('stage_camera_feeds') IS NOT NULL AS cameras,
    to_regclass('stage_competition_judges') IS NOT NULL AS judges,
    to_regclass('stage_judge_scores') IS NOT NULL AS scores`)
  const r = rows[0] || {}
  return Boolean(r.invites && r.cameras && r.judges && r.scores)
}

export async function isVerifiedUser(db, userId) {
  if (!UUID.test(String(userId || ''))) return false
  const { rows } = await db.query(
    `SELECT u.id,
      (u.nin_hash IS NOT NULL
       OR COALESCE((to_jsonb(u)->>'is_business_verified')::boolean, FALSE) = TRUE
       OR u.is_admin = TRUE
       OR EXISTS(SELECT 1 FROM hats h WHERE h.user_id = u.id AND h.is_verified = TRUE)
       OR EXISTS(SELECT 1 FROM escrows e WHERE (e.client_id = u.id OR e.talent_id = u.id) AND e.status = 'released')
      ) AS verified
     FROM users u WHERE u.id = $1`,
    [userId],
  )
  return Boolean(rows[0]?.verified)
}

export async function assertNoBlockBetween(db, userA, userB, message = 'Action unavailable due to a private block.') {
  if (!userA || !userB || userA === userB) return
  const { rows: meta } = await db.query("SELECT to_regclass('associate_links') IS NOT NULL AS has_links")
  if (!meta[0]?.has_links) return
  const { rows } = await db.query(
    `SELECT 1 FROM associate_links
     WHERE member_low = LEAST($1::uuid, $2::uuid)
       AND member_high = GREATEST($1::uuid, $2::uuid)
       AND status = 'blocked' LIMIT 1`,
    [userA, userB],
  )
  if (rows.length) throw bad(403, message)
}

export function computePhysicalStageLeaderboard({ entrants, judgeScores = [], verifiedVotesByTalent = new Map() }) {
  const scoresByTalent = new Map()
  for (const row of judgeScores) {
    const list = scoresByTalent.get(row.talent_id) || []
    list.push({
      judge_id: row.judge_id,
      judge_username: row.judge_username || null,
      score: Number(row.score || 0),
      criteria_note: row.criteria_note || '',
      updated_at: row.updated_at || null,
    })
    scoresByTalent.set(row.talent_id, list)
  }

  let totalVerifiedVotes = 0
  for (const entrant of entrants) {
    const count = Number(verifiedVotesByTalent.get(entrant.talent_id) || 0)
    totalVerifiedVotes += count
  }

  const enriched = entrants.map((entrant) => {
    const rubric = scoresByTalent.get(entrant.talent_id) || []
    const judgeAvg = rubric.length
      ? rubric.reduce((sum, item) => sum + item.score, 0) / rubric.length
      : 0
    const verifiedVotes = Number(verifiedVotesByTalent.get(entrant.talent_id) || 0)
    const viewerSharePct = totalVerifiedVotes > 0 ? (verifiedVotes / totalVerifiedVotes) * 100 : 0
    const judgeWeighted = Number((judgeAvg * JUDGE_WEIGHT).toFixed(2))
    const viewerWeighted = Number((viewerSharePct * VIEWER_WEIGHT).toFixed(2))
    const weightedScore = Number((judgeWeighted + viewerWeighted).toFixed(2))
    return {
      ...entrant,
      judge_scores: rubric,
      judge_score_count: rubric.length,
      judge_avg_score: Number(judgeAvg.toFixed(2)),
      verified_votes: verifiedVotes,
      viewer_share_pct: Number(viewerSharePct.toFixed(2)),
      judge_weighted_score: judgeWeighted,
      viewer_weighted_score: viewerWeighted,
      weighted_score: weightedScore,
    }
  })

  enriched.sort((a, b) => {
    if (b.weighted_score !== a.weighted_score) return b.weighted_score - a.weighted_score
    if (b.judge_avg_score !== a.judge_avg_score) return b.judge_avg_score - a.judge_avg_score
    if (b.verified_votes !== a.verified_votes) return b.verified_votes - a.verified_votes
    return new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime()
  })

  return enriched
}

async function resolveInvitee(client, body) {
  if (UUID.test(String(body.invitee_id || ''))) {
    const { rows } = await client.query(
      'SELECT id, username, full_name, role, is_admin FROM users WHERE id = $1',
      [body.invitee_id],
    )
    return rows[0] || null
  }
  const cleanUsername = String(body.username || '').trim().replace(/^@/, '')
  if (cleanUsername.length >= 3) {
    const { rows } = await client.query(
      'SELECT id, username, full_name, role, is_admin FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
      [cleanUsername],
    )
    return rows[0] || null
  }
  return null
}

export async function inviteToStage(client, comp, actorId, actorIsAdmin, body) {
  if (comp.host_id !== actorId && !(actorIsAdmin && comp.admin_oversight)) {
    throw bad(403, 'Only the host or overseeing admin can send Stage invitations.')
  }
  if (!['registration', 'live'].includes(comp.status)) {
    throw bad(409, 'Invitations can only be sent while registration or the live stage is open.')
  }
  const inviteRole = String(body.invite_role || '')
  if (!['entrant', 'judge'].includes(inviteRole)) {
    throw bad(400, 'Choose whether to invite an entrant or a judge.')
  }
  if (inviteRole === 'entrant' && comp.status !== 'registration') {
    throw bad(409, 'Entrant invitations are only open during registration.')
  }
  const invitee = await resolveInvitee(client, body)
  if (!invitee) throw bad(404, 'Invited user account not found.')
  if (invitee.id === comp.host_id) throw bad(403, 'The host cannot be invited as an entrant or judge.')

  await assertNoBlockBetween(client, comp.host_id, invitee.id)
  await assertNoBlockBetween(client, actorId, invitee.id)

  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : ''

  if (inviteRole === 'entrant') {
    if (!['talent', 'dual'].includes(invitee.role)) {
      throw bad(403, 'Only Talent or Dual accounts may be invited as Stage entrants.')
    }
    const { rows: asJudge } = await client.query(
      `SELECT 1 FROM stage_competition_judges WHERE competition_id = $1 AND judge_id = $2 AND status = 'active'`,
      [comp.id, invitee.id],
    )
    if (asJudge.length) throw bad(409, 'This user is already seated as a judge for this competition.')
    const { rows: pendingJudgeInvite } = await client.query(
      `SELECT 1 FROM stage_competition_invitations
       WHERE competition_id = $1 AND invitee_id = $2 AND invite_role = 'judge' AND status IN ('pending','accepted')`,
      [comp.id, invitee.id],
    )
    if (pendingJudgeInvite.length) throw bad(409, 'This user has a judge invitation in this competition.')
  }

  if (inviteRole === 'judge') {
    const verified = await isVerifiedUser(client, invitee.id)
    if (!verified) {
      throw bad(403, 'Judges must have a verified ChombuTar account (NIN, verified Hat, verified business, or completed deal).')
    }
    const { rows: asEntrant } = await client.query(
      `SELECT 1 FROM stage_competition_entrants WHERE competition_id = $1 AND talent_id = $2`,
      [comp.id, invitee.id],
    )
    if (asEntrant.length) throw bad(409, 'Contestants cannot serve as judges in the same competition.')

    const { rows: entrantInvite } = await client.query(
      `SELECT 1 FROM stage_competition_invitations
       WHERE competition_id = $1 AND invitee_id = $2 AND invite_role = 'entrant' AND status IN ('pending','accepted')`,
      [comp.id, invitee.id],
    )
    if (entrantInvite.length) throw bad(409, 'Users invited as entrants cannot also be invited as judges.')

    const { rows: entrants } = await client.query(
      `SELECT talent_id FROM stage_competition_entrants WHERE competition_id = $1`,
      [comp.id],
    )
    for (const row of entrants) {
      await assertNoBlockBetween(client, invitee.id, row.talent_id, 'Judge is blocked with a participating contestant.')
    }

    const { rows: activeJudges } = await client.query(
      `SELECT COUNT(*)::int AS n FROM stage_competition_judges WHERE competition_id = $1 AND status = 'active'`,
      [comp.id],
    )
    const { rows: pendingInvites } = await client.query(
      `SELECT COUNT(*)::int AS n FROM stage_competition_invitations
       WHERE competition_id = $1 AND invite_role = 'judge' AND status = 'pending' AND invitee_id <> $2`,
      [comp.id, invitee.id],
    )
    if (Number(activeJudges[0].n) + Number(pendingInvites[0].n) >= MAX_STAGE_JUDGES) {
      throw bad(409, `A Physical Stage may have at most ${MAX_STAGE_JUDGES} judges seated or invited.`)
    }
  }

  const { rows: existing } = await client.query(
    `SELECT id, status FROM stage_competition_invitations
     WHERE competition_id = $1 AND invitee_id = $2 AND invite_role = $3 FOR UPDATE`,
    [comp.id, invitee.id, inviteRole],
  )
  if (existing[0]?.status === 'accepted') {
    throw bad(409, `This user already accepted the ${inviteRole} invitation.`)
  }

  const { rows: saved } = await client.query(
    `INSERT INTO stage_competition_invitations
      (competition_id, invitee_id, invited_by, invite_role, status, note)
     VALUES ($1, $2, $3, $4, 'pending', $5)
     ON CONFLICT (competition_id, invitee_id, invite_role) DO UPDATE
       SET invited_by = EXCLUDED.invited_by,
           status = 'pending',
           note = EXCLUDED.note,
           responded_at = NULL,
           created_at = NOW()
     RETURNING id, competition_id, invitee_id, invite_role, status, note, created_at`,
    [comp.id, invitee.id, actorId, inviteRole, note],
  )
  return { ok: true, invitation: saved[0] }
}

export async function respondStageInvite(client, comp, userId, body) {
  const decision = String(body.decision || '')
  if (!['accept', 'decline'].includes(decision)) throw bad(400, 'Decision must be accept or decline.')
  const inviteRole = body.invite_role ? String(body.invite_role) : null
  if (inviteRole && !['entrant', 'judge'].includes(inviteRole)) throw bad(400, 'Invalid invite role.')

  const { rows } = await client.query(
    `SELECT * FROM stage_competition_invitations
     WHERE competition_id = $1 AND invitee_id = $2 AND status = 'pending'
       AND ($3::text IS NULL OR invite_role = $3::text)
     ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
    [comp.id, userId, inviteRole],
  )
  const invite = rows[0]
  if (!invite) throw bad(404, 'No pending Stage invitation found for your account.')

  if (decision === 'accept') {
    if (invite.invite_role === 'entrant') {
      if (comp.status !== 'registration') throw bad(409, 'Registration has already closed.')
      const { rows: userRows } = await client.query('SELECT role FROM users WHERE id = $1', [userId])
      if (!['talent', 'dual'].includes(userRows[0]?.role)) throw bad(403, 'Only Talent accounts may compete.')
    } else if (invite.invite_role === 'judge') {
      if (!['registration', 'live'].includes(comp.status)) throw bad(409, 'Competition is already closed.')
      if (comp.host_id === userId) throw bad(403, 'Host cannot serve as a judge.')
      const verified = await isVerifiedUser(client, userId)
      if (!verified) throw bad(403, 'Verified account status is required to judge.')
      const { rows: asEntrant } = await client.query(
        `SELECT 1 FROM stage_competition_entrants WHERE competition_id = $1 AND talent_id = $2`,
        [comp.id, userId],
      )
      if (asEntrant.length) throw bad(409, 'Contestants cannot also judge this competition.')
      const { rows: entrants } = await client.query(
        `SELECT talent_id FROM stage_competition_entrants WHERE competition_id = $1`,
        [comp.id],
      )
      for (const row of entrants) {
        await assertNoBlockBetween(client, userId, row.talent_id, 'Blocked with a participating contestant.')
      }
      const { rows: activeJudges } = await client.query(
        `SELECT COUNT(*)::int AS n FROM stage_competition_judges
         WHERE competition_id = $1 AND status = 'active' AND judge_id <> $2`,
        [comp.id, userId],
      )
      if (Number(activeJudges[0].n) >= MAX_STAGE_JUDGES) {
        throw bad(409, `All ${MAX_STAGE_JUDGES} judge seats are already filled.`)
      }
      await client.query(
        `INSERT INTO stage_competition_judges (competition_id, judge_id, appointed_by, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT (competition_id, judge_id) DO UPDATE SET status = 'active', appointed_by = EXCLUDED.appointed_by`,
        [comp.id, userId, invite.invited_by],
      )
    }
  }

  const nextStatus = decision === 'accept' ? 'accepted' : 'declined'
  const { rows: updated } = await client.query(
    `UPDATE stage_competition_invitations
     SET status = $2, responded_at = NOW()
     WHERE id = $1
     RETURNING id, competition_id, invitee_id, invite_role, status, responded_at`,
    [invite.id, nextStatus],
  )
  return { ok: true, invitation: updated[0] }
}

export async function registerCameraFeed(client, comp, actorId, actorIsAdmin, body) {
  if (!['registration', 'live'].includes(comp.status)) {
    throw bad(409, 'Cameras cannot be changed after the competition ends.')
  }
  const targetTalentId = UUID.test(String(body.talent_id || '')) ? body.talent_id : actorId
  const canManage = targetTalentId === actorId || comp.host_id === actorId || (actorIsAdmin && comp.admin_oversight)
  if (!canManage) throw bad(403, 'You can only manage your own camera feeds unless you are host or overseeing admin.')

  const { rows: entrantRows } = await client.query(
    `SELECT stream_id FROM stage_competition_entrants WHERE competition_id = $1 AND talent_id = $2`,
    [comp.id, targetTalentId],
  )
  if (!entrantRows.length) throw bad(404, 'Participant must join the Stage before configuring cameras.')

  if (body.camera_id && UUID.test(String(body.camera_id))) {
    const { rows: camRows } = await client.query(
      `SELECT * FROM stage_camera_feeds WHERE id = $1 AND competition_id = $2 AND talent_id = $3 FOR UPDATE`,
      [body.camera_id, comp.id, targetTalentId],
    )
    if (!camRows.length) throw bad(404, 'Camera feed not found.')
    const setPrimary = body.is_primary === true
    const nextActive = typeof body.is_active === 'boolean' ? body.is_active : camRows[0].is_active
    if (setPrimary) {
      await client.query(
        `UPDATE stage_camera_feeds SET is_primary = FALSE WHERE competition_id = $1 AND talent_id = $2`,
        [comp.id, targetTalentId],
      )
    }
    const { rows: updated } = await client.query(
      `UPDATE stage_camera_feeds
       SET is_primary = CASE WHEN $2::boolean THEN TRUE ELSE is_primary END,
           is_active = $3
       WHERE id = $1 RETURNING *`,
      [body.camera_id, setPrimary, nextActive],
    )
    return { ok: true, camera: updated[0] }
  }

  const label = typeof body.camera_label === 'string' ? body.camera_label.trim() : ''
  if (label.length < 2 || label.length > 80) throw bad(400, 'Camera label must be 2–80 characters.')
  const angle = String(body.camera_angle || 'main')
  if (!CAMERA_ANGLES.has(angle)) throw bad(400, 'Choose a valid camera angle.')

  let streamId = entrantRows[0].stream_id
  if (body.stream_id != null && body.stream_id !== '') {
    if (!UUID.test(String(body.stream_id))) throw bad(400, 'Invalid camera stream ID.')
    const { rows: ownedStream } = await client.query(
      `SELECT id FROM live_streams
       WHERE id = $1 AND talent_id = $2 AND status IN ('live','reconnecting') AND media_status = 'connected'`,
      [body.stream_id, targetTalentId],
    )
    if (!ownedStream.length) throw bad(409, 'Extra camera feeds must reference one of your active connected Live streams.')
    streamId = body.stream_id
  }

  const { rows: countRows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM stage_camera_feeds WHERE competition_id = $1 AND talent_id = $2`,
    [comp.id, targetTalentId],
  )
  if (Number(countRows[0].n) >= MAX_CAMERAS_PER_ENTRANT) {
    throw bad(409, `Each contestant may configure up to ${MAX_CAMERAS_PER_ENTRANT} cameras per Stage.`)
  }

  const isPrimary = body.is_primary === true || Number(countRows[0].n) === 0
  if (isPrimary) {
    await client.query(
      `UPDATE stage_camera_feeds SET is_primary = FALSE WHERE competition_id = $1 AND talent_id = $2`,
      [comp.id, targetTalentId],
    )
  }

  const { rows: inserted } = await client.query(
    `INSERT INTO stage_camera_feeds
      (competition_id, talent_id, stream_id, camera_label, camera_angle, is_primary, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, TRUE)
     RETURNING *`,
    [comp.id, targetTalentId, streamId, label, angle, isPrimary],
  )
  return { ok: true, camera: inserted[0] }
}

export async function setStageFocus(client, comp, actorId, actorIsAdmin, body) {
  if (comp.host_id !== actorId && !(actorIsAdmin && comp.admin_oversight)) {
    throw bad(403, 'Only the host or overseeing admin can switch participant focus.')
  }
  if (!['registration', 'live'].includes(comp.status)) {
    throw bad(409, 'Focus cannot be changed after a competition closes.')
  }
  if (body.clear === true) {
    await client.query(
      `UPDATE stage_competitions
       SET focused_talent_id = NULL, focused_camera_id = NULL, focused_updated_at = NOW()
       WHERE id = $1`,
      [comp.id],
    )
    return { ok: true, focused_talent_id: null, focused_camera_id: null }
  }

  let talentId = body.talent_id && UUID.test(String(body.talent_id)) ? body.talent_id : null
  let cameraId = body.camera_id && UUID.test(String(body.camera_id)) ? body.camera_id : null

  if (cameraId) {
    const { rows: cam } = await client.query(
      `SELECT id, talent_id FROM stage_camera_feeds
       WHERE id = $1 AND competition_id = $2 AND is_active = TRUE`,
      [cameraId, comp.id],
    )
    if (!cam.length) throw bad(404, 'Active camera feed not found in this competition.')
    if (talentId && cam[0].talent_id !== talentId) {
      throw bad(400, 'Selected camera feed does not belong to that participant.')
    }
    talentId = cam[0].talent_id
  }

  if (!talentId) throw bad(400, 'Choose an entrant or camera feed to focus.')
  const { rows: entrant } = await client.query(
    `SELECT 1 FROM stage_competition_entrants WHERE competition_id = $1 AND talent_id = $2`,
    [comp.id, talentId],
  )
  if (!entrant.length) throw bad(404, 'Participant is not entered in this competition.')

  await client.query(
    `UPDATE stage_competitions
     SET focused_talent_id = $2, focused_camera_id = $3, focused_updated_at = NOW()
     WHERE id = $1`,
    [comp.id, talentId, cameraId],
  )
  return { ok: true, focused_talent_id: talentId, focused_camera_id: cameraId }
}

export async function submitJudgeScore(client, comp, judgeId, body) {
  if (comp.status !== 'live') throw bad(409, 'Judges can only score while the competition is live.')
  const talentId = body.talent_id
  if (!UUID.test(String(talentId || ''))) throw bad(400, 'Choose a valid contestant to score.')
  if (talentId === judgeId) throw bad(403, 'Judges cannot score themselves.')

  const { rows: judgeRows } = await client.query(
    `SELECT 1 FROM stage_competition_judges WHERE competition_id = $1 AND judge_id = $2 AND status = 'active'`,
    [comp.id, judgeId],
  )
  if (!judgeRows.length) throw bad(403, 'Only appointed active judges may submit judge scores.')

  const { rows: entrant } = await client.query(
    `SELECT 1 FROM stage_competition_entrants WHERE competition_id = $1 AND talent_id = $2`,
    [comp.id, talentId],
  )
  if (!entrant.length) throw bad(404, 'Contestant is not in this Stage competition.')

  const score = Number(body.score)
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    throw bad(400, 'Judge score must be an integer between 0 and 100.')
  }
  const note = typeof body.criteria_note === 'string' ? body.criteria_note.trim().slice(0, 300) : ''

  const { rows: saved } = await client.query(
    `INSERT INTO stage_judge_scores (competition_id, judge_id, talent_id, score, criteria_note, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (competition_id, judge_id, talent_id) DO UPDATE
       SET score = EXCLUDED.score, criteria_note = EXCLUDED.criteria_note, updated_at = NOW()
     RETURNING competition_id, judge_id, talent_id, score, criteria_note, updated_at`,
    [comp.id, judgeId, talentId, score, note],
  )
  return { ok: true, judge_score: saved[0] }
}
