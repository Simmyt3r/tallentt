import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

const host = randomUUID()
const viewerA = randomUUID()
const viewerB = randomUUID()
const blockedViewer = randomUUID()
const musicHatId = randomUUID()
const designHatId = randomUUID()

let db
let live
let platform
let contextMod
let room

test.before(async () => {
  db = await testDatabase()
  global.__tworldPool = db.pool
  process.env.LIVE_VIDEO_PROVIDER = 'platform'

  await db.pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await db.pool.query(await readFile(new URL('../db/live-support.sql', import.meta.url), 'utf8'))
  await db.pool.query(await readFile(new URL('../db/patch-associates-2026-10.sql', import.meta.url), 'utf8'))
  await db.pool.query(await readFile(new URL('../db/patch-orbit-milestones-2026-11.sql', import.meta.url), 'utf8'))
  await db.pool.query(await readFile(new URL('../db/patch-live-stage-competitions-2026-10.sql', import.meta.url), 'utf8'))
  await db.pool.query(await readFile(new URL('../db/patch-live-interactions-2026-12.sql', import.meta.url), 'utf8'))

  for (const [id, name, role, bal] of [
    [host, 'host_talent', 'talent', 500],
    [viewerA, 'viewer_one', 'client', 20000],
    [viewerB, 'viewer_two', 'talent', 5000],
    [blockedViewer, 'blocked_viewer', 'client', 5000],
  ]) {
    await db.pool.query(
      `INSERT INTO users(id, full_name, username, email, password_hash, role, is_admin)
       VALUES($1, $2, $3, $4, 'test-only', $5, false)`,
      [id, name, name, `${name}@example.test`, role],
    )
    await db.pool.query(
      `INSERT INTO wallets(user_id, balance) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET balance = EXCLUDED.balance`,
      [id, bal],
    )
  }

  // Create two active Talent Hats for host (one matching Music category, one Design range)
  await db.pool.query(
    `INSERT INTO hats(id, user_id, hat_title, hat_name, username, category, role, price_type, rate, price_min, price_max, rate_unit, delivery_mode, active, feed_visible)
     VALUES
       ($1, $3, 'Live Acoustic Session', 'Live Acoustic Session', 'host_talent', 'Music', 'talent', 'fixed', 25000, NULL, NULL, 'day', 'Hybrid', true, true),
       ($2, $3, 'Cover Artwork Direction', 'Cover Artwork Direction', 'host_talent', 'Design', 'talent', 'range', NULL, 15000, 45000, 'custom', 'Remote', true, true)`,
    [musicHatId, designHatId, host],
  )

  // Block relationship between host and blockedViewer
  const [lo, hi] = host < blockedViewer ? [host, blockedViewer] : [blockedViewer, host]
  await db.pool.query(
    `INSERT INTO associate_links(member_low, member_high, requester_id, status) VALUES ($1, $2, $3, 'blocked')`,
    [lo, hi, host],
  )

  live = await import('../api/_lib/live.js')
  platform = await import('../api/_lib/platformLive.js')
  contextMod = await import('../shared/liveSessionContext.js')

  const created = await live.createStream(host, { title: 'Afrobeats Acoustic Jam', category: 'Music' })
  room = created.stream
  await platform.uploadPlatformSegment(host, {
    stream_id: room.id,
    sequence: 1,
    mime_type: 'video/webm;codecs=vp8,opus',
    duration_ms: 2000,
    media: Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(64)]).toString('base64'),
  })
})

test.after(async () => {
  await db?.close()
})

test('likeStream toggles likes on and off and emits updated totals', async () => {
  const first = await live.likeStream(viewerA, { stream_id: room.id })
  assert.equal(first.liked_by_me, true)
  assert.equal(first.likes, 1)

  const second = await live.likeStream(viewerB, { stream_id: room.id })
  assert.equal(second.liked_by_me, true)
  assert.equal(second.likes, 2)

  const toggledOff = await live.likeStream(viewerA, { stream_id: room.id })
  assert.equal(toggledOff.liked_by_me, false)
  assert.equal(toggledOff.likes, 1)

  const afterView = await live.getStream(room.id, viewerA)
  assert.equal(afterView.liked_by_me, false)
  assert.equal(afterView.likes, 1)
})

test('share counts are recorded per user/day and kept strictly private to host', async () => {
  const viewerRes = await live.recordShare(viewerA, { stream_id: room.id, method: 'link' })
  assert.equal(viewerRes.shared, true)
  assert.equal('share_count' in viewerRes, false)

  // Duplicate share same UTC day by same user does not inflate count
  await live.recordShare(viewerA, { stream_id: room.id, method: 'native' })
  await live.recordShare(viewerB, { stream_id: room.id, method: 'link' })

  const viewerRoom = await live.getStream(room.id, viewerA)
  assert.equal('share_count' in viewerRoom, false)

  const list = await live.listStreams({ viewerId: host })
  assert.equal('share_count' in list[0], false)

  const hostRoom = await live.getStream(room.id, host)
  assert.equal(hostRoom.share_count, 2)

  const hostShareRes = await live.recordShare(host, { stream_id: room.id, method: 'link' })
  assert.equal(hostShareRes.share_count, 3)

  await assert.rejects(live.recordShare(viewerA, { stream_id: room.id, method: 'email' }), { status: 400 })
})

test('private emojis are private to sender and host and reject blocked/self/invalid emoji', async () => {
  await assert.rejects(live.sendPrivateEmoji(host, { stream_id: room.id, emoji: '🔥' }), { status: 400 })
  await assert.rejects(live.sendPrivateEmoji(viewerA, { stream_id: room.id, emoji: '💩' }), { status: 400 })
  await assert.rejects(live.sendPrivateEmoji(blockedViewer, { stream_id: room.id, emoji: '🔥' }), { status: 403 })

  await live.sendPrivateEmoji(viewerA, { stream_id: room.id, emoji: '🔥' })
  await live.sendPrivateEmoji(viewerB, { stream_id: room.id, emoji: '🎤' })

  const viewA = await live.getStream(room.id, viewerA)
  assert.equal(viewA.private_emojis.recent_by_me.length, 1)
  assert.equal(viewA.private_emojis.recent_by_me[0].emoji, '🔥')
  assert.equal(viewA.private_emojis.total, undefined)
  assert.equal(viewA.private_emojis.recent, undefined)

  const hostView = await live.getStream(room.id, host)
  assert.equal(hostView.private_emojis.total, 2)
  assert.equal(hostView.private_emojis.recent.length, 2)
})

test('quick questions match session context and Host Hats prioritize session category', async () => {
  const hostRoom = await live.getStream(room.id, host)
  assert.equal(hostRoom.host_hats.length, 2)
  assert.equal(hostRoom.host_hats[0].id, musicHatId)
  assert.equal('views' in hostRoom.host_hats[0], false)

  assert.equal(hostRoom.session_context.category, 'Music')
  assert.equal(hostRoom.session_context.matching_hat_id, musicHatId)
  assert.ok(hostRoom.quick_questions.length >= 3)
  assert.ok(hostRoom.quick_questions.some((q) => q.message.includes('Music') && q.message.includes('Afrobeats Acoustic Jam')))
  assert.ok(hostRoom.quick_questions.some((q) => q.message.includes('Live Acoustic Session')))

  const rangeContext = contextMod.buildLiveSessionContext({
    stream: { id: room.id, title: 'Album Cover Sprint', category: 'Design', status: 'live' },
    hostHats: hostRoom.host_hats,
    competition: { id: randomUUID(), title: 'Visual Clash', status: 'live' },
  })
  assert.equal(rangeContext.session_context.matching_hat_id, designHatId)
  assert.ok(rangeContext.quick_questions.some((q) => q.id === 'competition_followup' && q.message.includes('Visual Clash')))
})

test('private inquiries are strictly 1-to-1 with zero public chat leakage', async () => {
  const hostRoom = await live.getStream(room.id, host)
  const validQqId = hostRoom.quick_questions[0].id

  await assert.rejects(
    live.sendPrivateInquiry(viewerA, { stream_id: room.id, body: 'Test', quick_question_id: 'does_not_exist' }),
    { status: 400 },
  )
  await assert.rejects(
    live.sendPrivateInquiry(blockedViewer, { stream_id: room.id, body: 'Blocked hello' }),
    { status: 403 },
  )
  await assert.rejects(
    live.sendPrivateInquiry(host, { stream_id: room.id, body: 'Self message' }),
    { status: 400 },
  )

  const sentA = await live.sendPrivateInquiry(viewerA, {
    stream_id: room.id,
    body: hostRoom.quick_questions[0].message,
    quick_question_id: validQqId,
  })
  const sentB = await live.sendPrivateInquiry(viewerB, {
    stream_id: room.id,
    body: 'Private question from viewer B only',
  })

  // Viewer A sees only Viewer A's inquiry, never Viewer B's
  const roomA = await live.getStream(room.id, viewerA)
  assert.equal(roomA.private_inquiries.length, 1)
  assert.equal(roomA.private_inquiries[0].id, sentA.inquiry.id)

  // Non-host cannot reply
  await assert.rejects(
    live.replyPrivateInquiry(viewerB, { stream_id: room.id, inquiry_id: sentA.inquiry.id, reply_body: 'Fake reply' }),
    { status: 403 },
  )

  // Host sees both and replies privately to Viewer A
  const roomHost = await live.getStream(room.id, host)
  assert.equal(roomHost.private_inquiries.length, 2)

  const replied = await live.replyPrivateInquiry(host, {
    stream_id: room.id,
    inquiry_id: sentA.inquiry.id,
    reply_body: 'Yes, I am open this weekend for acoustic sets.',
  })
  assert.equal(replied.inquiry.reply_body, 'Yes, I am open this weekend for acoustic sets.')

  const roomAAfter = await live.getStream(room.id, viewerA)
  assert.equal(roomAAfter.private_inquiries[0].reply_body, 'Yes, I am open this weekend for acoustic sets.')

  const roomBAfter = await live.getStream(room.id, viewerB)
  assert.equal(roomBAfter.private_inquiries.length, 1)
  assert.equal(roomBAfter.private_inquiries[0].id, sentB.inquiry.id)
  assert.equal(roomBAfter.private_inquiries[0].reply_body, null)
})

test('quick tips via talent-sponsor credit host wallet and debit supporter idempotently', async () => {
  const idem = randomUUID()
  const tip = await live.sendSupport(viewerA, {
    stream_id: room.id,
    gift_id: 'talent-sponsor',
    custom_amount: 1000,
    idempotency_key: idem,
  })
  assert.equal(tip.already_processed, false)
  assert.equal(tip.transaction.gross_amount, 1000)
  assert.equal(tip.transaction.platform_fee, 200)
  assert.equal(tip.transaction.net_amount, 800)

  const replay = await live.sendSupport(viewerA, {
    stream_id: room.id,
    gift_id: 'talent-sponsor',
    custom_amount: 1000,
    idempotency_key: idem,
  })
  assert.equal(replay.already_processed, true)

  const { rows: balances } = await db.pool.query(
    `SELECT user_id, balance FROM wallets WHERE user_id IN ($1, $2)`,
    [host, viewerA],
  )
  const byId = Object.fromEntries(balances.map((u) => [u.user_id, Number(u.balance)]))
  assert.equal(byId[viewerA], 19000)
  assert.equal(byId[host], 1300)
})

test('toggleKeepUp reuses associates follow & milestones and rejects self-KeepUp', async () => {
  await assert.rejects(live.toggleKeepUp(host, { stream_id: room.id }), { status: 400 })

  const followed = await live.toggleKeepUp(viewerA, { stream_id: room.id })
  assert.equal(followed.keeping_up, true)
  assert.equal(followed.keepup_count, 1)

  const viewerRoom = await live.getStream(room.id, viewerA)
  assert.equal(viewerRoom.keeping_up, true)
  assert.equal(viewerRoom.keepup_count, 1)

  const unfollowed = await live.toggleKeepUp(viewerA, { stream_id: room.id })
  assert.equal(unfollowed.keeping_up, false)
  assert.equal(unfollowed.keepup_count, 0)
})

test('ended streams reject likes, private emojis, and private inquiries cleanly', async () => {
  await live.endStream(host, { stream_id: room.id })

  await assert.rejects(live.likeStream(viewerA, { stream_id: room.id }), { status: 409 })
  await assert.rejects(live.sendPrivateEmoji(viewerA, { stream_id: room.id, emoji: '🔥' }), { status: 409 })
  await assert.rejects(live.sendPrivateInquiry(viewerA, { stream_id: room.id, body: 'Too late' }), { status: 409 })
  await assert.rejects(live.recordShare(viewerA, { stream_id: room.id, method: 'link' }), { status: 409 })
})
