// Task 17: Attendance and Cancellation
// Timestamps, page-open & camera checks, 10-minute check-in window, no-show reports,
// admin review, one reschedule, 48-hour both-silent auto-cancellation, and
// sponsor refunds/strikes gated behind resolved cancellation-fee matrix & single-attendee silent rule.
import { query, getClient } from './db.js'
import { creditWallet } from './wallet.js'
import { notifyUser } from './notifications.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })

const VALID_TARGET_TYPES = new Set(['escrow', 'stage_competition', 'stage_game_match'])
const VALID_SILENT_RULES = new Set([
  'unresolved_pending_policy',
  'grace_then_forfeit',
  'no_show_strike_and_refund',
  'manual_admin_split',
])

export const CHECK_IN_WINDOW_MINUTES = 10
export const CHECK_IN_EARLY_MINUTES = 30
export const BOTH_SILENT_HOURS = 48

function reqUuid(value, label = 'ID') {
  const s = String(value || '').trim()
  if (!UUID.test(s)) throw bad(400, `Invalid ${label}.`)
  return s
}

function parseDate(value, label = 'timestamp') {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw bad(400, `Invalid ${label}.`)
    return value
  }
  const d = new Date(value)
  if (!value || Number.isNaN(d.getTime())) throw bad(400, `Invalid ${label}.`)
  return d
}

function effectiveClock(overrideNow) {
  if (!overrideNow) return new Date()
  return parseDate(overrideNow, 'clock timestamp')
}

export async function attendanceSchemaInstalled(db = { query }) {
  const { rows } = await db.query(`SELECT
    to_regclass('attendance_cancellation_policy_config') IS NOT NULL AS cfg,
    to_regclass('scheduled_sessions') IS NOT NULL AS sess,
    to_regclass('session_attendance_logs') IS NOT NULL AS logs,
    to_regclass('attendance_no_show_reports') IS NOT NULL AS rpt,
    to_regclass('attendance_strikes') IS NOT NULL AS strk,
    to_regclass('attendance_sponsor_refunds') IS NOT NULL AS ref`)
  const r = rows[0] || {}
  return Boolean(r.cfg && r.sess && r.logs && r.rpt && r.strk && r.ref)
}

async function assertInstalled(db = { query }) {
  if (!(await attendanceSchemaInstalled(db))) {
    throw bad(503, 'Apply the Attendance and Cancellation migration in Admin first.')
  }
}

export async function getAttendancePolicyConfig(db = { query }) {
  if (!(await attendanceSchemaInstalled(db))) {
    return {
      installed: false,
      cancellation_fee_matrix_status: 'pending_resolution',
      cancellation_fee_matrix: {},
      single_attendee_silent_rule: 'unresolved_pending_policy',
      single_attendee_silent_status: 'pending_resolution',
      sponsor_refunds_and_strikes_enabled: false,
    }
  }
  const { rows } = await db.query('SELECT * FROM attendance_cancellation_policy_config WHERE id = 1')
  const row = rows[0] || {}
  const enabled =
    row.cancellation_fee_matrix_status === 'resolved' &&
    row.single_attendee_silent_status === 'resolved' &&
    row.single_attendee_silent_rule !== 'unresolved_pending_policy'
  return {
    installed: true,
    ...row,
    sponsor_refunds_and_strikes_enabled: enabled,
  }
}

async function loadTargetParticipants(client, targetType, targetId) {
  if (targetType === 'escrow') {
    const { rows } = await client.query(
      'SELECT id, client_id, talent_id, status FROM escrows WHERE id = $1 FOR UPDATE',
      [targetId],
    )
    const e = rows[0]
    if (!e) throw bad(404, 'Booking deal not found.')
    if (['cancelled', 'refunded'].includes(e.status)) {
      throw bad(409, 'Cannot schedule attendance for a cancelled or refunded deal.')
    }
    return {
      hostUserId: e.client_id,
      participants: [
        { userId: e.client_id, roleLabel: 'client' },
        { userId: e.talent_id, roleLabel: 'talent' },
      ],
    }
  }
  if (targetType === 'stage_competition') {
    const { rows } = await client.query(
      'SELECT id, host_id, status FROM stage_competitions WHERE id = $1 FOR UPDATE',
      [targetId],
    )
    const c = rows[0]
    if (!c) throw bad(404, 'Stage competition not found.')
    if (c.status === 'cancelled') throw bad(409, 'Cannot schedule a cancelled competition.')
    const { rows: ent } = await client.query(
      'SELECT talent_id FROM stage_competition_entrants WHERE competition_id = $1',
      [targetId],
    )
    const list = [{ userId: c.host_id, roleLabel: 'host' }]
    for (const row of ent) {
      if (row.talent_id !== c.host_id) list.push({ userId: row.talent_id, roleLabel: 'contestant' })
    }
    return { hostUserId: c.host_id, participants: list }
  }
  const { rows } = await client.query(
    'SELECT id, white_player_id, black_player_id, status FROM stage_game_matches WHERE id = $1 FOR UPDATE',
    [targetId],
  )
  const g = rows[0]
  if (!g) throw bad(404, 'Stage game match not found.')
  if (g.status === 'cancelled') throw bad(409, 'Cannot schedule a cancelled match.')
  const list = [{ userId: g.white_player_id, roleLabel: 'white' }]
  if (g.black_player_id) list.push({ userId: g.black_player_id, roleLabel: 'black' })
  return { hostUserId: g.white_player_id, participants: list }
}

export async function scheduleSession(actorId, body) {
  await assertInstalled()
  const targetType = String(body?.target_type || '').trim()
  if (!VALID_TARGET_TYPES.has(targetType)) {
    throw bad(400, 'target_type must be escrow, stage_competition, or stage_game_match.')
  }
  const targetId = reqUuid(body?.target_id, 'target_id')
  const scheduledStartAt = parseDate(body?.scheduled_start_at, 'scheduled_start_at')
  const requiresCameraCheck = body?.requires_camera_check !== false
  const extraParticipantIds = Array.isArray(body?.participant_ids)
    ? body.participant_ids.map((id) => reqUuid(id, 'participant_id'))
    : []

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: actorRows } = await client.query('SELECT is_admin FROM users WHERE id = $1', [actorId])
    const isAdmin = actorRows[0]?.is_admin === true
    const target = await loadTargetParticipants(client, targetType, targetId)
    const participantMap = new Map()
    for (const p of target.participants) participantMap.set(p.userId, p.roleLabel)
    for (const pid of extraParticipantIds) {
      if (!participantMap.has(pid)) participantMap.set(pid, 'participant')
    }

    if (!isAdmin && !participantMap.has(actorId)) {
      throw bad(403, 'Only participants or an admin can schedule attendance for this session.')
    }

    const { rows: existing } = await client.query(
      'SELECT * FROM scheduled_sessions WHERE target_type = $1 AND target_id = $2 FOR UPDATE',
      [targetType, targetId],
    )
    if (existing[0]) {
      await client.query('COMMIT')
      return { session: existing[0], already_exists: true }
    }

    const { rows: created } = await client.query(
      `INSERT INTO scheduled_sessions
         (target_type, target_id, host_user_id, requires_camera_check, scheduled_start_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [targetType, targetId, target.hostUserId, requiresCameraCheck, scheduledStartAt.toISOString(), actorId],
    )
    const session = created[0]

    for (const [uid, roleLabel] of participantMap.entries()) {
      await client.query(
        `INSERT INTO session_attendance_logs (session_id, user_id, role_label)
         VALUES ($1, $2, $3) ON CONFLICT (session_id, user_id) DO NOTHING`,
        [session.id, uid, roleLabel],
      )
    }

    await client.query('COMMIT')
    return { ok: true, session, already_exists: false }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function getSessionAttendance(viewerId, { sessionId = null, targetType = null, targetId = null } = {}) {
  await assertInstalled()
  let sessionRow
  if (sessionId) {
    reqUuid(sessionId, 'session_id')
    const { rows } = await query('SELECT * FROM scheduled_sessions WHERE id = $1', [sessionId])
    sessionRow = rows[0]
  } else if (targetType && targetId) {
    if (!VALID_TARGET_TYPES.has(targetType)) throw bad(400, 'Invalid target_type.')
    reqUuid(targetId, 'target_id')
    const { rows } = await query(
      'SELECT * FROM scheduled_sessions WHERE target_type = $1 AND target_id = $2',
      [targetType, targetId],
    )
    sessionRow = rows[0]
  } else {
    throw bad(400, 'Provide session_id or target_type + target_id.')
  }

  const policy = await getAttendancePolicyConfig()
  if (!sessionRow) return { session: null, logs: [], reports: [], policy }

  const [{ rows: logs }, { rows: viewerRows }, { rows: reports }] = await Promise.all([
    query(
      `SELECT l.*, u.username, u.full_name
       FROM session_attendance_logs l
       JOIN users u ON u.id = l.user_id
       WHERE l.session_id = $1
       ORDER BY l.created_at ASC`,
      [sessionRow.id],
    ),
    query('SELECT is_admin FROM users WHERE id = $1', [viewerId]),
    query(
      `SELECT r.*, rep.username AS reporter_username, acc.username AS reported_username
       FROM attendance_no_show_reports r
       JOIN users rep ON rep.id = r.reporter_id
       JOIN users acc ON acc.id = r.reported_user_id
       WHERE r.session_id = $1
       ORDER BY r.created_at DESC`,
      [sessionRow.id],
    ),
  ])

  const isAdmin = viewerRows[0]?.is_admin === true
  const isParticipant = logs.some((l) => l.user_id === viewerId) || sessionRow.host_user_id === viewerId
  if (!isAdmin && !isParticipant) throw bad(403, 'You do not have access to this attendance session.')

  const checkInDeadline = new Date(
    new Date(sessionRow.scheduled_start_at).getTime() + CHECK_IN_WINDOW_MINUTES * 60_000,
  )

  return {
    session: {
      ...sessionRow,
      check_in_deadline_at: checkInDeadline.toISOString(),
      reschedules_remaining: Math.max(0, 1 - Number(sessionRow.reschedule_count || 0)),
    },
    logs,
    reports,
    policy,
  }
}

async function lockSessionAndParticipant(client, sessionId, userId) {
  const { rows: sRows } = await client.query(
    'SELECT * FROM scheduled_sessions WHERE id = $1 FOR UPDATE',
    [sessionId],
  )
  const session = sRows[0]
  if (!session) throw bad(404, 'Scheduled session not found.')

  const { rows: lRows } = await client.query(
    'SELECT * FROM session_attendance_logs WHERE session_id = $1 AND user_id = $2 FOR UPDATE',
    [sessionId, userId],
  )
  const log = lRows[0]
  if (!log) throw bad(403, 'You are not a registered participant of this session.')
  return { session, log }
}

export async function recordPageOpen(userId, body) {
  await assertInstalled()
  const sessionId = reqUuid(body?.session_id, 'session_id')
  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { session } = await lockSessionAndParticipant(client, sessionId, userId)
    if (['cancelled', 'auto_cancelled', 'completed'].includes(session.status)) {
      throw bad(409, 'This session is already closed.')
    }
    const nowIso = effectiveClock(body?.now).toISOString()
    const { rows: updated } = await client.query(
      `UPDATE session_attendance_logs
       SET page_opened_at = COALESCE(page_opened_at, $3::timestamptz),
           last_seen_at = $3::timestamptz
       WHERE session_id = $1 AND user_id = $2
       RETURNING *`,
      [sessionId, userId, nowIso],
    )
    await client.query(
      'UPDATE scheduled_sessions SET last_activity_at = $2::timestamptz, updated_at = NOW() WHERE id = $1',
      [sessionId, nowIso],
    )
    await client.query('COMMIT')
    return { ok: true, log: updated[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function recordCameraCheck(userId, body) {
  await assertInstalled()
  const sessionId = reqUuid(body?.session_id, 'session_id')
  const cameraReady = body?.camera_ready === true
  const deviceLabel =
    typeof body?.camera_device_label === 'string' ? body.camera_device_label.trim().slice(0, 120) : null

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { session } = await lockSessionAndParticipant(client, sessionId, userId)
    if (['cancelled', 'auto_cancelled', 'completed'].includes(session.status)) {
      throw bad(409, 'This session is already closed.')
    }
    const nowIso = effectiveClock(body?.now).toISOString()
    const { rows: updated } = await client.query(
      `UPDATE session_attendance_logs
       SET page_opened_at = COALESCE(page_opened_at, $3::timestamptz),
           camera_checked_at = $3::timestamptz,
           camera_ready = $4,
           camera_device_label = COALESCE($5, camera_device_label),
           last_seen_at = $3::timestamptz
       WHERE session_id = $1 AND user_id = $2
       RETURNING *`,
      [sessionId, userId, nowIso, cameraReady, deviceLabel],
    )
    await client.query(
      'UPDATE scheduled_sessions SET last_activity_at = $2::timestamptz, updated_at = NOW() WHERE id = $1',
      [sessionId, nowIso],
    )
    await client.query('COMMIT')
    return { ok: true, log: updated[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function checkInWithinWindow(userId, body) {
  await assertInstalled()
  const sessionId = reqUuid(body?.session_id, 'session_id')
  const now = effectiveClock(body?.now)

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { session, log } = await lockSessionAndParticipant(client, sessionId, userId)
    if (['cancelled', 'auto_cancelled', 'completed'].includes(session.status)) {
      throw bad(409, 'This session is closed and can no longer accept check-ins.')
    }
    if (log.checked_in_at) {
      await client.query('COMMIT')
      return { ok: true, already_checked_in: true, log, session }
    }
    if (!log.page_opened_at) {
      throw bad(409, 'Open the session page before checking in.')
    }
    if (session.requires_camera_check && !log.camera_ready) {
      throw bad(409, 'Complete a passing camera check before checking in.')
    }

    const startMs = new Date(session.scheduled_start_at).getTime()
    const earliestMs = startMs - CHECK_IN_EARLY_MINUTES * 60_000
    const deadlineMs = startMs + CHECK_IN_WINDOW_MINUTES * 60_000
    const nowMs = now.getTime()

    if (nowMs < earliestMs) {
      throw bad(409, `Check-in opens ${CHECK_IN_EARLY_MINUTES} minutes before the scheduled start.`)
    }
    if (nowMs > deadlineMs) {
      await client.query(
        `UPDATE session_attendance_logs
         SET check_in_status = 'late', last_seen_at = $3::timestamptz
         WHERE session_id = $1 AND user_id = $2`,
        [sessionId, userId, now.toISOString()],
      )
      await client.query('COMMIT')
      throw bad(409, 'The 10-minute check-in window has closed.')
    }

    const { rows: updatedLog } = await client.query(
      `UPDATE session_attendance_logs
       SET checked_in_at = $3::timestamptz,
           check_in_status = 'checked_in',
           last_seen_at = $3::timestamptz
       WHERE session_id = $1 AND user_id = $2
       RETURNING *`,
      [sessionId, userId, now.toISOString()],
    )

    const { rows: allLogs } = await client.query(
      'SELECT check_in_status FROM session_attendance_logs WHERE session_id = $1',
      [sessionId],
    )
    const everyoneCheckedIn = allLogs.length > 0 && allLogs.every((l) => l.check_in_status === 'checked_in')
    const nextSessionStatus = everyoneCheckedIn ? 'checked_in' : session.status
    const { rows: updatedSession } = await client.query(
      `UPDATE scheduled_sessions
       SET status = $2, last_activity_at = $3::timestamptz, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [sessionId, nextSessionStatus, now.toISOString()],
    )

    await client.query('COMMIT')
    return {
      ok: true,
      already_checked_in: false,
      log: updatedLog[0],
      session: updatedSession[0],
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function rescheduleSession(userId, body) {
  await assertInstalled()
  const sessionId = reqUuid(body?.session_id, 'session_id')
  const newStart = parseDate(body?.new_scheduled_start_at, 'new_scheduled_start_at')
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
  if (reason.length < 5 || reason.length > 500) {
    throw bad(400, 'Provide a reschedule reason between 5 and 500 characters.')
  }
  const now = effectiveClock(body?.now)
  if (newStart.getTime() <= now.getTime()) {
    throw bad(400, 'Rescheduled time must be in the future.')
  }

  const client = await getClient()
  let otherParticipants = []
  try {
    await client.query('BEGIN')
    const { session } = await lockSessionAndParticipant(client, sessionId, userId)
    if (['completed', 'cancelled', 'auto_cancelled', 'in_progress', 'no_show_confirmed'].includes(session.status)) {
      throw bad(409, 'This session cannot be rescheduled in its current state.')
    }
    if (Number(session.reschedule_count || 0) >= 1) {
      throw bad(409, 'Only one reschedule is allowed per session.')
    }

    const { rows: updated } = await client.query(
      `UPDATE scheduled_sessions
       SET reschedule_count = reschedule_count + 1,
           rescheduled_from = scheduled_start_at,
           scheduled_start_at = $2::timestamptz,
           rescheduled_by = $3,
           rescheduled_at = $4::timestamptz,
           reschedule_reason = $5,
           status = 'scheduled',
           last_activity_at = $4::timestamptz,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [sessionId, newStart.toISOString(), userId, now.toISOString(), reason],
    )

    // Reset per-participant check-in state for the new window
    await client.query(
      `UPDATE session_attendance_logs
       SET checked_in_at = NULL, check_in_status = 'pending'
       WHERE session_id = $1`,
      [sessionId],
    )

    const { rows: others } = await client.query(
      'SELECT user_id FROM session_attendance_logs WHERE session_id = $1 AND user_id <> $2',
      [sessionId, userId],
    )
    otherParticipants = others.map((o) => o.user_id)
    await client.query('COMMIT')
    client.release()
    otherParticipants = { list: otherParticipants, released: true }

    for (const uid of otherParticipants.list) {
      await notifyUser({
        userId: uid,
        type: 'session_rescheduled',
        title: 'Session rescheduled',
        body: `Scheduled start moved to ${newStart.toISOString()}.`,
        metadata: { session_id: sessionId },
      }).catch(() => {})
    }

    return { ok: true, session: updated[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    if (!otherParticipants?.released) client.release()
  }
}

export async function reportNoShow(reporterId, body) {
  await assertInstalled()
  const sessionId = reqUuid(body?.session_id, 'session_id')
  const reportedUserId = reqUuid(body?.reported_user_id, 'reported_user_id')
  if (reportedUserId === reporterId) throw bad(400, 'You cannot report yourself as a no-show.')
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
  if (reason.length < 5 || reason.length > 500) {
    throw bad(400, 'No-show report reason must be between 5 and 500 characters.')
  }
  const evidence = body?.evidence && typeof body.evidence === 'object' && !Array.isArray(body.evidence)
    ? body.evidence
    : {}
  const now = effectiveClock(body?.now)

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { session } = await lockSessionAndParticipant(client, sessionId, reporterId)
    if (['cancelled', 'auto_cancelled', 'completed'].includes(session.status)) {
      throw bad(409, 'This session is already closed.')
    }

    const { rows: reportedLogs } = await client.query(
      'SELECT * FROM session_attendance_logs WHERE session_id = $1 AND user_id = $2 FOR UPDATE',
      [sessionId, reportedUserId],
    )
    const reportedLog = reportedLogs[0]
    if (!reportedLog) throw bad(404, 'Reported user is not a participant in this session.')
    if (reportedLog.checked_in_at) {
      throw bad(409, 'Cannot report no-show: this participant already checked in.')
    }

    const deadlineMs = new Date(session.scheduled_start_at).getTime() + CHECK_IN_WINDOW_MINUTES * 60_000
    if (now.getTime() <= deadlineMs) {
      throw bad(409, 'Wait until the 10-minute check-in window closes before submitting a no-show report.')
    }

    const { rows: inserted } = await client.query(
      `INSERT INTO attendance_no_show_reports
         (session_id, reporter_id, reported_user_id, reason, evidence)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING *`,
      [sessionId, reporterId, reportedUserId, reason, JSON.stringify({ ...evidence, reported_at: now.toISOString() })],
    )

    await client.query(
      `UPDATE scheduled_sessions
       SET status = 'no_show_review', updated_at = NOW()
       WHERE id = $1 AND status IN ('scheduled','checked_in')`,
      [sessionId],
    )

    await client.query('COMMIT')
    return { ok: true, report: inserted[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err.code === '23505') throw bad(409, 'You already submitted a no-show report for this participant.')
    throw err
  } finally {
    client.release()
  }
}

export async function adminNoShowQueue() {
  if (!(await attendanceSchemaInstalled())) {
    return { installed: false, reports: [], policy: await getAttendancePolicyConfig() }
  }
  const [{ rows: reports }, policy] = await Promise.all([
    query(
      `SELECT r.*, s.target_type, s.target_id, s.scheduled_start_at, s.status AS session_status,
              rep.username AS reporter_username, acc.username AS reported_username,
              acc_log.page_opened_at AS reported_page_opened_at,
              acc_log.camera_checked_at AS reported_camera_checked_at,
              acc_log.checked_in_at AS reported_checked_in_at
       FROM attendance_no_show_reports r
       JOIN scheduled_sessions s ON s.id = r.session_id
       JOIN users rep ON rep.id = r.reporter_id
       JOIN users acc ON acc.id = r.reported_user_id
       LEFT JOIN session_attendance_logs acc_log
         ON acc_log.session_id = r.session_id AND acc_log.user_id = r.reported_user_id
       ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at ASC
       LIMIT 100`,
    ),
    getAttendancePolicyConfig(),
  ])
  return { installed: true, reports, policy }
}

export async function adminReviewNoShow(adminId, body) {
  await assertInstalled()
  const reportId = reqUuid(body?.report_id, 'report_id')
  const decision = String(body?.decision || '').trim()
  if (!['confirmed_no_show', 'dismissed'].includes(decision)) {
    throw bad(400, 'decision must be confirmed_no_show or dismissed.')
  }
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 500) : ''

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: rRows } = await client.query(
      'SELECT * FROM attendance_no_show_reports WHERE id = $1 FOR UPDATE',
      [reportId],
    )
    const report = rRows[0]
    if (!report) throw bad(404, 'No-show report not found.')
    if (report.status !== 'pending') throw bad(409, 'This no-show report has already been reviewed.')
    if ([report.reporter_id, report.reported_user_id].includes(adminId)) {
      throw bad(403, 'Another admin must review a report you are party to.')
    }

    const { rows: updated } = await client.query(
      `UPDATE attendance_no_show_reports
       SET status = $2, reviewed_by = $3, reviewed_at = NOW(), review_note = $4
       WHERE id = $1
       RETURNING *`,
      [reportId, decision, adminId, note || null],
    )

    if (decision === 'confirmed_no_show') {
      await client.query(
        `UPDATE session_attendance_logs
         SET check_in_status = 'missed'
         WHERE session_id = $1 AND user_id = $2 AND checked_in_at IS NULL`,
        [report.session_id, report.reported_user_id],
      )
      await client.query(
        `UPDATE scheduled_sessions SET status = 'no_show_confirmed', updated_at = NOW() WHERE id = $1`,
        [report.session_id],
      )
    } else {
      const { rows: remainingPending } = await client.query(
        `SELECT COUNT(*)::int AS n FROM attendance_no_show_reports
         WHERE session_id = $1 AND status = 'pending'`,
        [report.session_id],
      )
      if (Number(remainingPending[0].n) === 0) {
        await client.query(
          `UPDATE scheduled_sessions
           SET status = 'scheduled', updated_at = NOW()
           WHERE id = $1 AND status = 'no_show_review'`,
          [report.session_id],
        )
      }
    }

    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
       VALUES ($1, 'attendance_no_show_review', 'attendance_no_show_report', $2, $3::jsonb)`,
      [
        adminId,
        reportId,
        JSON.stringify({ session_id: report.session_id, reported_user_id: report.reported_user_id, decision, note }),
      ],
    )

    await client.query('COMMIT')
    return { ok: true, report: updated[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function runAutoCancellationSweep(options = {}) {
  await assertInstalled()
  const now = effectiveClock(options?.now)
  const cutoffIso = new Date(now.getTime() - BOTH_SILENT_HOURS * 3600_000).toISOString()

  const client = await getClient()
  const cancelledIds = []
  try {
    await client.query('BEGIN')
    // Only auto-cancel when BOTH/ALL participants have zero check-ins AND zero page-open/camera activity
    // within the active session window, and >= 48 hours have passed with mutual silence.
    const { rows: candidates } = await client.query(
      `SELECT s.*
       FROM scheduled_sessions s
       WHERE s.status = 'scheduled'
         AND s.scheduled_start_at <= $1::timestamptz
         AND s.last_activity_at <= $1::timestamptz
         AND NOT EXISTS (
           SELECT 1 FROM session_attendance_logs l
           WHERE l.session_id = s.id
             AND (l.checked_in_at IS NOT NULL OR l.page_opened_at IS NOT NULL OR l.camera_checked_at IS NOT NULL)
         )
       FOR UPDATE OF s`,
      [cutoffIso],
    )

    const { rows: cancelTable } = await client.query(
      "SELECT to_regclass('deal_cancellation_records') IS NOT NULL AS exists",
    )
    const hasCancelRecords = Boolean(cancelTable[0]?.exists)

    for (const session of candidates) {
      await client.query(
        `UPDATE scheduled_sessions
         SET status = 'auto_cancelled',
             auto_cancelled_at = $2::timestamptz,
             auto_cancelled_reason = 'both_silent_48h',
             updated_at = NOW()
         WHERE id = $1`,
        [session.id, now.toISOString()],
      )

      if (session.target_type === 'escrow') {
        const { rows: eRows } = await client.query(
          `SELECT id, status, checkout_locked_at, checkout_reference
           FROM escrows WHERE id = $1 FOR UPDATE`,
          [session.target_id],
        )
        const escrow = eRows[0]
        if (escrow && escrow.status === 'not_funded' && !escrow.checkout_locked_at && !escrow.checkout_reference) {
          await client.query(
            `UPDATE escrows
             SET status = 'cancelled', contacts_unlocked = FALSE, messages_updated_at = NOW()
             WHERE id = $1`,
            [escrow.id],
          )
          if (hasCancelRecords) {
            await client.query(
              `INSERT INTO deal_cancellation_records (escrow_id, cancelled_by, reason, cancelled_at)
               VALUES ($1, $2, $3, $4::timestamptz)
               ON CONFLICT (escrow_id) DO NOTHING`,
              [
                escrow.id,
                session.host_user_id,
                'Auto-cancelled after 48 hours of mutual inactivity (both silent).',
                now.toISOString(),
              ],
            )
          }
        }
      }
      cancelledIds.push(session.id)
    }

    await client.query('COMMIT')
    return { ok: true, auto_cancelled_count: cancelledIds.length, session_ids: cancelledIds }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

function validateCancellationMatrix(matrix) {
  if (!matrix || typeof matrix !== 'object' || Array.isArray(matrix) || !Array.isArray(matrix.tiers) || !matrix.tiers.length) {
    throw bad(400, 'cancellation_fee_matrix must include a non-empty tiers array.')
  }
  return matrix.tiers.map((t, i) => {
    const minH = Number(t?.hours_before_min ?? 0)
    const refundPct = Number(t?.refund_pct)
    const feePct = Number(t?.fee_pct)
    const strikePoints = Number(t?.strike_points ?? 0)
    if (!Number.isInteger(minH) || minH < 0) throw bad(400, `Tier ${i + 1}: hours_before_min must be a non-negative integer.`)
    if (!Number.isInteger(refundPct) || !Number.isInteger(feePct) || refundPct < 0 || feePct < 0 || refundPct + feePct !== 100) {
      throw bad(400, `Tier ${i + 1}: refund_pct + fee_pct must be integers summing to 100.`)
    }
    if (!Number.isInteger(strikePoints) || strikePoints < 0 || strikePoints > 10) {
      throw bad(400, `Tier ${i + 1}: strike_points must be an integer between 0 and 10.`)
    }
    return {
      label: String(t?.label || `Tier ${i + 1}`).trim().slice(0, 60),
      hours_before_min: minH,
      refund_pct: refundPct,
      fee_pct: feePct,
      strike_points: strikePoints,
    }
  }).sort((a, b) => b.hours_before_min - a.hours_before_min)
}

export async function adminConfigureAttendancePolicy(adminId, body) {
  await assertInstalled()
  const matrix = body?.cancellation_fee_matrix ? validateCancellationMatrix(body.cancellation_fee_matrix) : null
  const silentRule = body?.single_attendee_silent_rule ? String(body.single_attendee_silent_rule).trim() : null
  if (silentRule && !VALID_SILENT_RULES.has(silentRule)) {
    throw bad(400, 'Invalid single_attendee_silent_rule.')
  }

  const resolveBoth =
    body?.resolve_policies === true && body?.owner_confirmation === 'RESOLVE ATTENDANCE POLICIES'
  if (body?.resolve_policies === true && !resolveBoth) {
    throw bad(403, 'Explicit owner confirmation is required to resolve attendance cancellation policies.')
  }

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: curRows } = await client.query(
      'SELECT * FROM attendance_cancellation_policy_config WHERE id = 1 FOR UPDATE',
    )
    const cur = curRows[0] || {}

    const nextMatrixObj = matrix ? { tiers: matrix } : cur.cancellation_fee_matrix || {}
    const nextSilentRule = silentRule || cur.single_attendee_silent_rule || 'unresolved_pending_policy'

    if (resolveBoth) {
      if (!Array.isArray(nextMatrixObj.tiers) || nextMatrixObj.tiers.length === 0) {
        throw bad(400, 'Configure a valid cancellation-fee matrix before resolving.')
      }
      if (nextSilentRule === 'unresolved_pending_policy') {
        throw bad(400, 'Select a concrete single-attendee silent rule before resolving.')
      }
    }

    const nextMatrixStatus = resolveBoth
      ? 'resolved'
      : matrix
        ? 'pending_resolution'
        : cur.cancellation_fee_matrix_status || 'pending_resolution'
    const nextSilentStatus = resolveBoth
      ? 'resolved'
      : silentRule && silentRule !== cur.single_attendee_silent_rule
        ? 'pending_resolution'
        : cur.single_attendee_silent_status || 'pending_resolution'

    const { rows: updated } = await client.query(
      `UPDATE attendance_cancellation_policy_config
       SET cancellation_fee_matrix = $1::jsonb,
           cancellation_fee_matrix_status = $2,
           single_attendee_silent_rule = $3,
           single_attendee_silent_status = $4,
           resolved_by = CASE WHEN $5 THEN $6 ELSE resolved_by END,
           resolved_at = CASE WHEN $5 THEN NOW() ELSE resolved_at END,
           updated_at = NOW()
       WHERE id = 1
       RETURNING *`,
      [JSON.stringify(nextMatrixObj), nextMatrixStatus, nextSilentRule, nextSilentStatus, resolveBoth, adminId],
    )

    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'attendance_policy_config', 'attendance_policy', $2::jsonb)`,
      [
        adminId,
        JSON.stringify({
          cancellation_fee_matrix_status: nextMatrixStatus,
          single_attendee_silent_rule: nextSilentRule,
          single_attendee_silent_status: nextSilentStatus,
        }),
      ],
    )

    await client.query('COMMIT')
    const row = updated[0] || {}
    return {
      ok: true,
      policy: {
        installed: true,
        ...row,
        sponsor_refunds_and_strikes_enabled:
          row.cancellation_fee_matrix_status === 'resolved' &&
          row.single_attendee_silent_status === 'resolved' &&
          row.single_attendee_silent_rule !== 'unresolved_pending_policy',
      },
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function applySponsorRefundOrStrike(adminId, body) {
  await assertInstalled()
  const sessionId = reqUuid(body?.session_id, 'session_id')
  const issueStrike = body?.issue_strike === true
  const issueSponsorRefund = body?.issue_sponsor_refund === true
  if (!issueStrike && !issueSponsorRefund) {
    throw bad(400, 'Request issue_strike and/or issue_sponsor_refund.')
  }

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const policy = await getAttendancePolicyConfig(client)
    if (
      policy.cancellation_fee_matrix_status !== 'resolved' ||
      policy.single_attendee_silent_status !== 'resolved' ||
      policy.single_attendee_silent_rule === 'unresolved_pending_policy'
    ) {
      throw bad(
        409,
        'Sponsor refunds and strikes are blocked until both the cancellation-fee matrix and single-attendee silent case are resolved.',
      )
    }

    const { rows: sRows } = await client.query(
      'SELECT * FROM scheduled_sessions WHERE id = $1 FOR UPDATE',
      [sessionId],
    )
    const session = sRows[0]
    if (!session) throw bad(404, 'Scheduled session not found.')

    let strikeRecord = null
    let refundRecord = null

    if (issueStrike) {
      const targetUserId = reqUuid(body?.target_user_id, 'target_user_id')
      const strikeReason = typeof body?.strike_reason === 'string' ? body.strike_reason.trim() : ''
      if (strikeReason.length < 5 || strikeReason.length > 500) {
        throw bad(400, 'Strike reason must be 5–500 characters.')
      }
      const points = Number(body?.strike_points ?? 1)
      if (!Number.isInteger(points) || points < 1 || points > 10) {
        throw bad(400, 'strike_points must be an integer between 1 and 10.')
      }
      const ref = `att_strike_${sessionId}_${targetUserId}`
      const { rows: sIns } = await client.query(
        `INSERT INTO attendance_strikes
           (session_id, user_id, report_id, issued_by, strike_reason, points, reference)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (reference) DO NOTHING
         RETURNING *`,
        [sessionId, targetUserId, body?.report_id ? reqUuid(body.report_id, 'report_id') : null, adminId, strikeReason, points, ref],
      )
      if (!sIns[0]) {
        const { rows: existingStrike } = await client.query(
          'SELECT * FROM attendance_strikes WHERE reference = $1',
          [ref],
        )
        strikeRecord = { ...existingStrike[0], already_issued: true }
      } else {
        strikeRecord = { ...sIns[0], already_issued: false }
      }
    }

    if (issueSponsorRefund) {
      const sponsorId = reqUuid(body?.sponsor_id, 'sponsor_id')
      const grossNaira = Number(body?.gross_refund_naira)
      if (!Number.isInteger(grossNaira) || grossNaira <= 0) {
        throw bad(400, 'gross_refund_naira must be a positive integer.')
      }
      const hoursBefore = Number(body?.hours_before_start ?? 0)
      const tiers = Array.isArray(policy.cancellation_fee_matrix?.tiers)
        ? policy.cancellation_fee_matrix.tiers
        : []
      const tier =
        tiers.find((t) => hoursBefore >= Number(t.hours_before_min || 0)) || tiers[tiers.length - 1]
      if (!tier) throw bad(409, 'Resolved cancellation-fee matrix has no matching tier.')

      const refundNaira = Math.floor((grossNaira * Number(tier.refund_pct)) / 100)
      const feeRetained = grossNaira - refundNaira
      const ref = `att_sponsor_refund_${sessionId}_${sponsorId}`

      const { rows: existingRef } = await client.query(
        'SELECT * FROM attendance_sponsor_refunds WHERE reference = $1',
        [ref],
      )
      if (existingRef[0]) {
        refundRecord = { ...existingRef[0], already_issued: true }
      } else {
        if (refundNaira > 0) {
          await creditWallet(client, {
            userId: sponsorId,
            amount: refundNaira,
            type: 'sponsor_refund',
            reference: ref,
          })
        }
        const sponsoredId = body?.sponsored_id ? reqUuid(body.sponsored_id, 'sponsored_id') : null
        const { rows: rIns } = await client.query(
          `INSERT INTO attendance_sponsor_refunds
             (session_id, sponsored_id, sponsor_id, gross_amount_naira, fee_retained_naira,
              refund_amount_naira, applied_tier_label, reference, issued_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [sessionId, sponsoredId, sponsorId, grossNaira, feeRetained, refundNaira, tier.label, ref, adminId],
        )
        if (sponsoredId) {
          const { rows: hasLed } = await client.query("SELECT to_regclass('stage_sponsored_ledger') IS NOT NULL AS ok")
          if (hasLed[0]?.ok) {
            await client.query(
              `INSERT INTO stage_sponsored_ledger
                 (sponsored_id, bucket, recipient_id, amount_naira, status, reference, notes)
               VALUES ($1, 'participant', $2, $3, 'refunded', $4, $5)
               ON CONFLICT (reference) DO NOTHING`,
              [sponsoredId, sponsorId, refundNaira, ref, `Attendance policy refund (${tier.label})`],
            )
          }
        }
        refundRecord = { ...rIns[0], already_issued: false }
      }
    }

    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
       VALUES ($1, 'attendance_refund_or_strike', 'scheduled_session', $2, $3::jsonb)`,
      [
        adminId,
        sessionId,
        JSON.stringify({
          issue_strike: issueStrike,
          issue_sponsor_refund: issueSponsorRefund,
          strike_id: strikeRecord?.id || null,
          refund_id: refundRecord?.id || null,
        }),
      ],
    )

    await client.query('COMMIT')
    return { ok: true, strike: strikeRecord, sponsor_refund: refundRecord }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
