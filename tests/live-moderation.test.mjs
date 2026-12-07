import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

const adminId = randomUUID()
const hostId = randomUUID()
const offenderId = randomUUID()
const reporterA = randomUUID()
const reporterB = randomUUID()
const reporterC = randomUUID()
const clientUserId = randomUUID()
const clientHatId = randomUUID()
const talentHatId = randomUUID()
const sealedEscrowId = randomUUID()

let db
let live
let mod
let assoc
let privacy
let deals
let activeStream
let offenderStream

test.before(async () => {
  db = await testDatabase()
  global.__tworldPool = db.pool
  process.env.LIVE_VIDEO_PROVIDER = 'platform'

  for (const file of [
    '../db/schema.sql',
    '../db/live-support.sql',
    '../db/patch-associates-2026-10.sql',
    '../db/patch-subscriber-content-privacy-2026-10.sql',
    '../db/patch-orbit-milestones-2026-11.sql',
    '../db/patch-deal-read-status-2026-12.sql',
    '../db/patch-live-interactions-2026-12.sql',
    '../db/patch-live-moderation-2026-12.sql',
  ]) {
    await db.pool.query(await readFile(new URL(file, import.meta.url), 'utf8'))
  }

  for (const [id, username, role, isAdmin] of [
    [adminId, 'mod_admin', 'dual', true],
    [hostId, 'live_host', 'talent', false],
    [offenderId, 'repeat_offender', 'dual', false],
    [reporterA, 'reporter_one', 'client', false],
    [reporterB, 'reporter_two', 'client', false],
    [reporterC, 'reporter_three', 'client', false],
    [clientUserId, 'deal_client', 'client', false],
  ]) {
    await db.pool.query(
      `INSERT INTO users(id, full_name, username, email, password_hash, role, is_admin)
       VALUES($1, $2, $3, $4, 'test-only', $5, $6)`,
      [id, username, username, `${username}@example.test`, role, isAdmin],
    )
    await db.pool.query(`INSERT INTO wallets(user_id, balance) VALUES ($1, 50000)`, [id])
  }

  await db.pool.query(
    `INSERT INTO hats(id, user_id, hat_title, hat_name, username, category, role, price_type, rate, rate_unit, delivery_mode, active, feed_visible)
     VALUES
       ($1, $3, 'Client Project Brief', 'Client Project Brief', 'deal_client', 'Design', 'client', 'fixed', 20000, 'day', 'Remote', true, true),
       ($2, $4, 'Talent Studio Session', 'Talent Studio Session', 'live_host', 'Music', 'talent', 'fixed', 25000, 'day', 'Hybrid', true, true)`,
    [clientHatId, talentHatId, clientUserId, hostId],
  )

  // Existing funded sealed deal between hostId and clientUserId
  await db.pool.query(
    `INSERT INTO escrows(id, hat_id, client_id, talent_id, amount, status, work_status, contacts_unlocked, agreed_at, funded_at)
     VALUES ($1, $2, $3, $4, 25000, 'secured', 'in_progress', true, NOW(), NOW())`,
    [sealedEscrowId, talentHatId, clientUserId, hostId],
  )

  live = await import('../api/_lib/live.js')
  mod = await import('../api/_lib/liveModeration.js')
  assoc = await import('../api/_lib/associates.js')
  privacy = await import('../api/_lib/contentPrivacy.js')
  deals = await import('../api/_lib/myDeals.js')

  const hostCreated = await live.createStream(hostId, { title: 'Studio Vocal Live', category: 'Music' })
  activeStream = hostCreated.stream

  const offCreated = await live.createStream(offenderId, { title: 'Offender Jam', category: 'Music' })
  offenderStream = offCreated.stream

  const segmentPayload = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(64)]).toString('base64')
  const platform = await import('../api/_lib/platformLive.js')
  for (const s of [activeStream, offenderStream]) {
    await platform.uploadPlatformSegment(s.talent_id, {
      stream_id: s.id,
      sequence: 1,
      mime_type: 'video/webm;codecs=vp8,opus',
      duration_ms: 2000,
      media: segmentPayload,
    })
  }
})

test.after(async () => {
  await db?.close()
})

test('Admin-reviewed Live reports escalate: 1st warning -> 2nd 24h Inquire -> 3rd 7d Live restriction', async () => {
  // Self report blocked
  await assert.rejects(
    mod.submitLiveReport(offenderId, { stream_id: offenderStream.id, reason: 'spam' }),
    { status: 403 },
  )

  // Reporter A submits report on offender stream -> dismissed by admin (0 strikes added)
  const r0 = await mod.submitLiveReport(reporterA, {
    stream_id: offenderStream.id,
    reason: 'spam',
    details: 'False alarm check',
  })
  assert.equal(r0.report.status, 'pending')
  await mod.resolveLiveReport(adminId, { report_id: r0.report.id, decision: 'dismiss', note: 'No violation' })
  let state = await mod.getMyModerationState(offenderId)
  assert.equal(state.active_strikes, 0)

  // Strike 1: warning (confirmed report from reporter B on offenderStream)
  const r1 = await mod.submitLiveReport(reporterB, {
    stream_id: offenderStream.id,
    reason: 'harassment',
    details: 'First confirmed violation',
  })
  const d1 = await mod.resolveLiveReport(adminId, { report_id: r1.report.id, decision: 'confirm', note: 'Warning #1' })
  assert.equal(d1.moderation_action.strike_level, 1)
  assert.equal(d1.moderation_action.action_type, 'warning')
  assert.equal(d1.moderation_action.restriction_scope, 'none')

  // Offender can still send Private Inquire on activeStream after 1st warning
  await live.sendPrivateInquiry(offenderId, { stream_id: activeStream.id, body: 'Still allowed on strike 1' })

  // Strike 2: 24-hour Inquire restriction (confirmed report on offender's second stream)
  await live.endStream(offenderId, { stream_id: offenderStream.id })
  const s2 = await live.createStream(offenderId, { title: 'Second Stream', category: 'Music' })
  const r2 = await mod.submitLiveReport(reporterC, {
    stream_id: s2.stream.id,
    reason: 'scam',
    details: 'Second confirmed pattern',
  })
  const d2 = await mod.resolveLiveReport(adminId, { report_id: r2.report.id, decision: 'confirm', note: 'Strike #2 24h Inquire' })
  assert.equal(d2.moderation_action.strike_level, 2)
  assert.equal(d2.moderation_action.action_type, 'inquire_24h')
  assert.equal(d2.moderation_action.restriction_scope, 'inquire')
  assert.ok(d2.moderation_action.restriction_until)

  // Private Inquire now rejected (403)
  await assert.rejects(
    live.sendPrivateInquiry(offenderId, { stream_id: activeStream.id, body: 'Blocked during 24h restriction' }),
    { status: 403 },
  )

  // Strike 3: 7-day Live restriction
  await live.endStream(offenderId, { stream_id: s2.stream.id })
  const s3 = await live.createStream(offenderId, { title: 'Third Stream', category: 'Music' })
  const r3 = await mod.submitLiveReport(reporterA, {
    stream_id: s3.stream.id,
    reason: 'unsafe_content',
    details: 'Third confirmed pattern',
  })
  const d3 = await mod.resolveLiveReport(adminId, { report_id: r3.report.id, decision: 'confirm', note: 'Strike #3 7d Live ban' })
  assert.equal(d3.moderation_action.strike_level, 3)
  assert.equal(d3.moderation_action.action_type, 'live_7d')
  assert.equal(d3.moderation_action.restriction_scope, 'live')

  await live.endStream(offenderId, { stream_id: s3.stream.id })

  // Going Live now rejected (403)
  await assert.rejects(
    live.createStream(offenderId, { title: 'Should Fail', category: 'Music' }),
    { status: 403 },
  )

  state = await mod.getMyModerationState(offenderId)
  assert.equal(state.active_strikes, 3)
  assert.ok(state.inquire_restricted_until)
  assert.ok(state.live_restricted_until)
})

test('Appeals carry 48-hour SLA and admin approval overturns strike & lifts restriction', async () => {
  const before = await mod.getMyModerationState(offenderId)
  const strike3 = before.actions.find((a) => a.strike_level === 3)
  const strike2 = before.actions.find((a) => a.strike_level === 2)
  assert.ok(strike3 && strike2)

  // Appeal on strike 3
  const { appeal } = await mod.submitModerationAppeal(offenderId, {
    moderation_action_id: strike3.id,
    explanation: 'This was a misunderstanding during an approved live music rehearsal.',
  })
  const slaHours = (new Date(appeal.due_at).getTime() - new Date(appeal.created_at).getTime()) / 3600000
  assert.ok(Math.abs(slaHours - 48) < 0.05)

  // Appeal appears in admin queue with SLA metadata
  const queue = await mod.adminLiveModerationQueue()
  const queued = queue.appeals.find((a) => a.id === appeal.id)
  assert.ok(queued)
  assert.equal(queued.is_overdue, false)
  assert.ok(queued.hours_remaining > 47)

  // Approve appeal -> strike 3 overturned and 7-day Live restriction lifted
  const resolved = await mod.resolveModerationAppeal(adminId, {
    appeal_id: appeal.id,
    decision: 'approve',
    note: 'Verified rehearsal context',
  })
  assert.equal(resolved.appeal.status, 'approved')
  assert.equal(resolved.moderation_action.status, 'overturned')
  assert.equal(resolved.sla_met, true)

  // Offender can create a Live stream again once strike 3 is lifted
  const postAppealStream = await live.createStream(offenderId, { title: 'Cleared Live', category: 'Music' })
  assert.ok(postAppealStream.stream.id)

  // Appeal on strike 2 denied -> 24-hour Inquire restriction remains active
  const { appeal: appeal2 } = await mod.submitModerationAppeal(offenderId, {
    moderation_action_id: strike2.id,
    explanation: 'Please review the private inquiry context for strike two as well.',
  })
  const denied = await mod.resolveModerationAppeal(adminId, {
    appeal_id: appeal2.id,
    decision: 'deny',
    note: 'Evidence upheld',
  })
  assert.equal(denied.appeal.status, 'denied')
  assert.equal(denied.moderation_action.status, 'active')
  await assert.rejects(
    live.sendPrivateInquiry(offenderId, { stream_id: activeStream.id, body: 'Still restricted after denial' }),
    { status: 403 },
  )
})

test('Platform-wide private block/unblock blocks private interactions without cancelling existing sealed deals', async () => {
  // Block directly even with no prior associate link
  const blocked = await assoc.associatesAction(hostId, {
    action: 'associate_block',
    other_id: clientUserId,
  })
  assert.equal(blocked.status, 'blocked')
  assert.equal(blocked.blocked_by_me, true)

  // Existing sealed escrow remains completely intact
  const { rows: escrowsAfterBlock } = await db.pool.query(
    `SELECT status, work_status, amount, contacts_unlocked FROM escrows WHERE id = $1`,
    [sealedEscrowId],
  )
  assert.equal(escrowsAfterBlock[0].status, 'secured')
  assert.equal(escrowsAfterBlock[0].work_status, 'in_progress')
  assert.equal(escrowsAfterBlock[0].amount, 25000)
  assert.equal(escrowsAfterBlock[0].contacts_unlocked, true)

  // Platform-wide private interactions blocked:
  await assert.rejects(live.sendPrivateEmoji(clientUserId, { stream_id: activeStream.id, emoji: '🔥' }), { status: 403 })
  await assert.rejects(live.sendPrivateInquiry(clientUserId, { stream_id: activeStream.id, body: 'Hello?' }), { status: 403 })
  await assert.rejects(live.toggleKeepUp(clientUserId, { stream_id: activeStream.id }), { status: 403 })
  await assert.rejects(privacy.assertShowroomInquiryAllowed(hostId, clientUserId), { status: 403 })
  await assert.rejects(deals.createApplicationRequest(hostId, clientHatId, 'Applying while blocked'), { status: 403 })

  // Non-blocker cannot unblock
  await assert.rejects(
    assoc.associatesAction(clientUserId, { action: 'associate_unblock', other_id: hostId }),
    { status: 403 },
  )

  // Room state reflects block ownership cleanly
  const viewerRoom = await live.getStream(activeStream.id, clientUserId)
  assert.equal(viewerRoom.block_status.blocked, true)
  assert.equal(viewerRoom.block_status.blocked_by_me, false)

  const hostRoom = await live.getStream(activeStream.id, hostId)
  assert.ok(hostRoom.blocked_user_ids.includes(clientUserId))

  // Blocker unblocks -> interactions succeed again; sealed deal still intact
  const unblocked = await assoc.associatesAction(hostId, {
    action: 'associate_unblock',
    other_id: clientUserId,
  })
  assert.equal(unblocked.status, 'removed')
  assert.equal(unblocked.blocked_by_me, false)

  const emojiRes = await live.sendPrivateEmoji(clientUserId, { stream_id: activeStream.id, emoji: '🔥' })
  assert.equal(emojiRes.ok, true)

  const inqRes = await live.sendPrivateInquiry(clientUserId, { stream_id: activeStream.id, body: 'Available next week?' })
  assert.ok(inqRes.inquiry.id)
})
