import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

const clientId = randomUUID()
const talentId = randomUUID()
const sponsorId = randomUUID()
const adminId = randomUUID()
const hatId = randomUUID()
const escrow1 = randomUUID()
const escrow2 = randomUUID()
const escrow3 = randomUUID()

let db, pool, att

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool

  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-deal-cancellation-records-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/live-support.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-live-stage-competitions-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-physical-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-games-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-sponsored-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-attendance-cancellation-2026-12.sql', import.meta.url), 'utf8'))

  for (const [id, username, role, isAdmin, nin] of [
    [clientId, 'att_client', 'client', false, 'nin_ac'],
    [talentId, 'att_talent', 'talent', false, 'nin_at'],
    [sponsorId, 'att_sponsor', 'client', false, 'nin_as'],
    [adminId, 'att_admin', 'dual', true, 'nin_aa'],
  ]) {
    await pool.query(
      `INSERT INTO users(id, username, full_name, email, password_hash, role, is_admin, nin_hash)
       VALUES($1, $2, $2, $3, 'hash', $4, $5, $6)`,
      [id, username, `${username}@example.test`, role, isAdmin, nin],
    )
  }

  await pool.query(
    `INSERT INTO hats(id, user_id, hat_title, hat_name, username, category, role, rate, currency, active)
     VALUES($1, $2, 'Video Editing Session', 'Edit Session', 'att_talent', 'Content Creation', 'talent', 5000, 'NGN', TRUE)`,
    [hatId, talentId],
  )

  for (const [eid, status] of [
    [escrow1, 'secured'],
    [escrow2, 'not_funded'],
    [escrow3, 'not_funded'],
  ]) {
    await pool.query(
      `INSERT INTO escrows(id, hat_id, client_id, talent_id, amount, status)
       VALUES($1, $2, $3, $4, 5000, $5)`,
      [eid, hatId, clientId, talentId, status],
    )
  }

  await pool.query(`INSERT INTO wallets(user_id, balance) VALUES($1, 0)`, [sponsorId])

  att = await import('../api/_lib/attendanceCancellation.js')
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('page-open, camera checks, 10-minute check-in window, and single reschedule limit', async () => {
  const start = new Date('2026-12-10T10:00:00.000Z')
  const { session } = await att.scheduleSession(clientId, {
    target_type: 'escrow',
    target_id: escrow1,
    scheduled_start_at: start.toISOString(),
  })
  assert.equal(session.check_in_window_minutes, 10)
  assert.equal(session.reschedule_count, 0)

  // Cannot check in before page open & camera check
  await assert.rejects(
    () => att.checkInWithinWindow(clientId, { session_id: session.id, now: '2026-12-10T10:02:00.000Z' }),
    (err) => err.status === 409 && /Open the session page/.test(err.message),
  )

  await att.recordPageOpen(clientId, { session_id: session.id, now: '2026-12-10T09:55:00.000Z' })
  await assert.rejects(
    () => att.checkInWithinWindow(clientId, { session_id: session.id, now: '2026-12-10T10:02:00.000Z' }),
    (err) => err.status === 409 && /camera check/.test(err.message),
  )

  await att.recordCameraCheck(clientId, {
    session_id: session.id,
    camera_ready: true,
    camera_device_label: 'Front Cam',
    now: '2026-12-10T09:56:00.000Z',
  })

  // Client checks in within 10-minute window (+9m)
  const checkedIn = await att.checkInWithinWindow(clientId, {
    session_id: session.id,
    now: '2026-12-10T10:09:00.000Z',
  })
  assert.equal(checkedIn.ok, true)
  assert.equal(checkedIn.log.check_in_status, 'checked_in')
  assert.ok(checkedIn.log.page_opened_at)
  assert.ok(checkedIn.log.camera_checked_at)

  // Talent opens & passes camera, tries checking in 1 second after 10-minute window (+10m01s)
  await att.recordPageOpen(talentId, { session_id: session.id, now: '2026-12-10T10:10:01.000Z' })
  await att.recordCameraCheck(talentId, {
    session_id: session.id,
    camera_ready: true,
    now: '2026-12-10T10:10:01.000Z',
  })
  await assert.rejects(
    () => att.checkInWithinWindow(talentId, { session_id: session.id, now: '2026-12-10T10:10:01.000Z' }),
    (err) => err.status === 409 && /10-minute check-in window has closed/.test(err.message),
  )

  // Reschedule once allowed, second reschedule rejected
  const resched1 = await att.rescheduleSession(clientId, {
    session_id: session.id,
    new_scheduled_start_at: '2026-12-11T12:00:00.000Z',
    reason: 'Mutual schedule conflict',
    now: '2026-12-10T10:12:00.000Z',
  })
  assert.equal(resched1.session.reschedule_count, 1)

  await assert.rejects(
    () =>
      att.rescheduleSession(talentId, {
        session_id: session.id,
        new_scheduled_start_at: '2026-12-12T12:00:00.000Z',
        reason: 'Another reschedule attempt',
        now: '2026-12-10T10:15:00.000Z',
      }),
    (err) => err.status === 409 && /Only one reschedule/.test(err.message),
  )
})

test('no-show reports, admin review, and gated sponsor refunds & strikes pending matrix + single-attendee policy', async () => {
  const detail = await att.getSessionAttendance(clientId, { targetType: 'escrow', targetId: escrow1 })
  const sessionId = detail.session.id

  // Reporting before 10m window closes on new rescheduled time (2026-12-11T12:00:00Z) fails
  await assert.rejects(
    () =>
      att.reportNoShow(clientId, {
        session_id: sessionId,
        reported_user_id: talentId,
        reason: 'Talent did not arrive on time',
        now: '2026-12-11T12:05:00.000Z',
      }),
    (err) => err.status === 409 && /10-minute check-in window/.test(err.message),
  )

  // Report after 10m window closes succeeds
  const reported = await att.reportNoShow(clientId, {
    session_id: sessionId,
    reported_user_id: talentId,
    reason: 'Talent never checked in within the 10-minute window.',
    now: '2026-12-11T12:12:00.000Z',
  })
  assert.equal(reported.report.status, 'pending')

  const queue = await att.adminNoShowQueue()
  assert.ok(queue.reports.some((r) => r.id === reported.report.id))

  const reviewed = await att.adminReviewNoShow(adminId, {
    report_id: reported.report.id,
    decision: 'confirmed_no_show',
    note: 'Verified talent absent past 10m deadline',
  })
  assert.equal(reviewed.report.status, 'confirmed_no_show')

  // Sponsor refunds and strikes MUST remain blocked while matrix & single-attendee rule are pending
  await assert.rejects(
    () =>
      att.applySponsorRefundOrStrike(adminId, {
        session_id: sessionId,
        issue_strike: true,
        target_user_id: talentId,
        strike_reason: 'Confirmed no-show strike',
        strike_points: 1,
        issue_sponsor_refund: true,
        sponsor_id: sponsorId,
        gross_refund_naira: 10000,
      }),
    (err) => err.status === 409 && /cancellation-fee matrix and single-attendee silent case are resolved/.test(err.message),
  )

  // Save draft rule only -> still blocked until explicitly resolved with confirmation
  await att.adminConfigureAttendancePolicy(adminId, {
    single_attendee_silent_rule: 'no_show_strike_and_refund',
    cancellation_fee_matrix: {
      tiers: [
        { label: 'Full notice (>=24h)', hours_before_min: 24, refund_pct: 90, fee_pct: 10, strike_points: 0 },
        { label: 'Late/No-show (<24h)', hours_before_min: 0, refund_pct: 80, fee_pct: 20, strike_points: 2 },
      ],
    },
  })
  await assert.rejects(
    () =>
      att.applySponsorRefundOrStrike(adminId, {
        session_id: sessionId,
        issue_strike: true,
        target_user_id: talentId,
        strike_reason: 'Still blocked until resolved',
      }),
    (err) => err.status === 409,
  )

  // Resolve both policies explicitly
  const resolvedPolicy = await att.adminConfigureAttendancePolicy(adminId, {
    resolve_policies: true,
    owner_confirmation: 'RESOLVE ATTENDANCE POLICIES',
  })
  assert.equal(resolvedPolicy.policy.sponsor_refunds_and_strikes_enabled, true)

  // Now strike + sponsor refund execute idempotently
  const applied = await att.applySponsorRefundOrStrike(adminId, {
    session_id: sessionId,
    issue_strike: true,
    target_user_id: talentId,
    report_id: reported.report.id,
    strike_reason: 'Confirmed no-show after 10m window',
    strike_points: 2,
    issue_sponsor_refund: true,
    sponsor_id: sponsorId,
    gross_refund_naira: 10000,
    hours_before_start: 0,
  })
  assert.equal(applied.strike.points, 2)
  assert.equal(Number(applied.sponsor_refund.refund_amount_naira), 8000)
  assert.equal(Number(applied.sponsor_refund.fee_retained_naira), 2000)

  // Retry is idempotent (no double wallet credit or duplicate strike)
  const retry = await att.applySponsorRefundOrStrike(adminId, {
    session_id: sessionId,
    issue_strike: true,
    target_user_id: talentId,
    strike_reason: 'Confirmed no-show after 10m window',
    strike_points: 2,
    issue_sponsor_refund: true,
    sponsor_id: sponsorId,
    gross_refund_naira: 10000,
    hours_before_start: 0,
  })
  assert.equal(retry.strike.already_issued, true)
  assert.equal(retry.sponsor_refund.already_issued, true)

  const { rows: wRows } = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [sponsorId])
  assert.equal(Number(wRows[0].balance), 8000)
})

test('48-hour both-silent auto-cancellation cancels mutual silent sessions but preserves single-attendee silent sessions', async () => {
  const startOld = '2026-12-01T10:00:00.000Z'
  // Reset both-silent activity timestamps cleanly
  const { session: bothSilent } = await att.scheduleSession(clientId, {
    target_type: 'escrow',
    target_id: escrow2,
    scheduled_start_at: startOld,
  })
  const { session: singleSilent } = await att.scheduleSession(clientId, {
    target_type: 'escrow',
    target_id: escrow3,
    scheduled_start_at: startOld,
  })
  // Make singleSilent have client activity (only talent silent), and keep bothSilent untouched at startOld
  await pool.query('UPDATE scheduled_sessions SET last_activity_at = $2 WHERE id = $1', [bothSilent.id, startOld])
  await att.recordPageOpen(clientId, { session_id: singleSilent.id, now: '2026-12-01T10:01:00.000Z' })
  await pool.query('UPDATE scheduled_sessions SET last_activity_at = $2 WHERE id = $1', [singleSilent.id, startOld])

  const sweep = await att.runAutoCancellationSweep({ now: '2026-12-03T10:05:00.000Z' })
  assert.ok(sweep.session_ids.includes(bothSilent.id))
  assert.equal(sweep.session_ids.includes(singleSilent.id), false)

  const { rows: s2 } = await pool.query('SELECT status, auto_cancelled_reason FROM scheduled_sessions WHERE id = $1', [bothSilent.id])
  assert.equal(s2[0].status, 'auto_cancelled')
  assert.equal(s2[0].auto_cancelled_reason, 'both_silent_48h')

  const { rows: e2 } = await pool.query('SELECT status FROM escrows WHERE id = $1', [escrow2])
  assert.equal(e2[0].status, 'cancelled')

  const { rows: e3 } = await pool.query('SELECT status FROM escrows WHERE id = $1', [escrow3])
  assert.equal(e3[0].status, 'not_funded')
})
