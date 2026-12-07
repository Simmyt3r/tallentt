import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

let database
let pool
let live
let discovery
let checkout
let qr
let lifecycle
let financeReporting
let milestones
let escrowsHandler
let adPreview

const hostId = randomUUID()
const viewerId = randomUUID()
const richClientId = randomUUID()
const brokeViewerId = randomUUID()
const adminId = randomUUID()
let streamId
let hatId
let standardHatId

async function insertUser(id, username, role = 'client', ageHours = 72, isAdmin = false) {
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role, is_admin, created_at)
     VALUES ($1, $2, $3, $4, 'hash', $5, $6, NOW() - ($7::int * INTERVAL '1 hour'))`,
    [id, username, username, `${username}@test.local`, role, isAdmin, ageHours],
  )
  await pool.query(`INSERT INTO wallets (user_id, balance) VALUES ($1, 0) ON CONFLICT (user_id) DO NOTHING`, [id])
}

test.before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool
  process.env.LIVE_MEDIA_MODE = 'mediamtx'
  process.env.LIVE_MEDIA_ALLOW_FALLBACK = '0'
  process.env.LIVEKIT_URL = 'wss://livekit.test.invalid'
  process.env.LIVEKIT_API_KEY = 'devkey'
  process.env.LIVEKIT_API_SECRET = 'secret1234567890'
  delete process.env.LIVE_PLATFORM_FEE_BPS

  const files = [
    '../db/schema.sql',
    '../db/live-support.sql',
    '../db/patch-associates-2026-10.sql',
    '../db/patch-monetization-2026-10.sql',
    '../db/patch-dual-role-billing-2026-10.sql',
    '../db/patch-orbit-milestones-2026-11.sql',
    '../db/patch-orbit-verified-2026-11.sql',
    '../db/patch-orbit-explorer-proof-2026-11.sql',
    '../db/patch-live-interactions-2026-12.sql',
    '../db/patch-live-moderation-2026-12.sql',
    '../db/patch-live-monetization-2026-12.sql',
    '../db/patch-ad-finance-foundation-2026-11.sql',
    '../db/patch-ad-campaign-management-2026-11.sql',
    '../db/patch-ad-sponsored-slots-2026-11.sql',
  ]
  for (const file of files) {
    await pool.query(await readFile(new URL(file, import.meta.url), 'utf8'))
  }

  live = await import('../api/_lib/live.js')
  discovery = await import('../api/_lib/qualifiedDiscovery.js')
  checkout = await import('../api/_lib/bookingCheckout.js')
  qr = await import('../api/_lib/bookingQr.js')
  lifecycle = await import('../api/_lib/bookingLifecycle.js')
  financeReporting = await import('../api/_lib/financeReporting.js')
  milestones = await import('../api/_lib/verifiedMilestones.js')
  escrowsHandler = (await import('../api/escrows/index.js')).default
  adPreview = await import('../api/_lib/adSettlementPreview.js')

  await insertUser(hostId, 'live_monetization_host', 'talent', 96)
  await insertUser(viewerId, 'live_monetization_viewer', 'client', 96)
  await insertUser(richClientId, 'live_book_client', 'client', 96)
  await insertUser(brokeViewerId, 'broke_tipper', 'client', 96)
  await insertUser(adminId, 'finance_mod_admin', 'client', 240, true)

  await pool.query(`UPDATE wallets SET balance = 50000 WHERE user_id = $1`, [viewerId])
  await pool.query(`UPDATE wallets SET balance = 500000 WHERE user_id = $1`, [richClientId])
  await pool.query(`UPDATE wallets SET balance = 50 WHERE user_id = $1`, [brokeViewerId])

  const h1 = await pool.query(
    `INSERT INTO hats (user_id, username, hat_name, hat_title, category, role, price_type, rate, rate_unit, currency, active, feed_visible)
     VALUES ($1, 'live_monetization_host', 'Live Acoustic', 'Live Acoustic Performance', 'Music', 'talent', 'fixed', 20000, 'day', 'NGN', TRUE, TRUE)
     RETURNING id`,
    [hostId],
  )
  hatId = h1.rows[0].id
  const h2 = await pool.query(
    `INSERT INTO hats (user_id, username, hat_name, hat_title, category, role, price_type, rate, rate_unit, currency, active, feed_visible)
     VALUES ($1, 'live_monetization_host', 'Standard Studio', 'Standard Studio Session', 'Music', 'talent', 'fixed', 20000, 'day', 'NGN', TRUE, TRUE)
     RETURNING id`,
    [hostId],
  )
  standardHatId = h2.rows[0].id

  const streamRes = await live.createStream(hostId, {
    title: 'Late Night Showcase Live',
    category: 'Music',
  })
  streamId = streamRes.stream.id
  await pool.query(
    `UPDATE live_streams SET status = 'live', media_status = 'connected', started_at = NOW() WHERE id = $1`,
    [streamId],
  )
})

test.after(async () => {
  await database?.close()
  delete global.__tworldPool
})

test('Live sessions and reactions (likes, shares, private emojis, private inquiries) earn zero money and zero Orbit', async () => {
  const hostBefore = await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [hostId])
  const viewerBefore = await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [viewerId])

  await live.likeStream(viewerId, { stream_id: streamId })
  await live.recordShare(viewerId, { stream_id: streamId, method: 'link' })
  await live.sendPrivateEmoji(viewerId, { stream_id: streamId, emoji: '🔥' })
  const inq = await live.sendPrivateInquiry(viewerId, { stream_id: streamId, body: 'Do you travel for acoustic gigs?' })
  await live.replyPrivateInquiry(hostId, { stream_id: streamId, inquiry_id: inq.inquiry.id, reply_body: 'Yes, nationwide.' })

  const hostAfter = await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [hostId])
  const viewerAfter = await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [viewerId])
  assert.equal(hostAfter.rows[0].balance, hostBefore.rows[0].balance)
  assert.equal(viewerAfter.rows[0].balance, viewerBefore.rows[0].balance)

  const { rows: orbitEvents } = await pool.query(
    `SELECT COUNT(*)::int AS c FROM orbit_verified_events WHERE actor_id IN ($1, $2) OR beneficiary_id IN ($1, $2)`,
    [hostId, viewerId],
  )
  assert.equal(orbitEvents[0].c, 0)
})

test('20% platform fee on tips with atomic rollback, idempotency, and admin reporting', async () => {
  const idem = randomUUID()
  const tip = await live.sendSupport(viewerId, {
    stream_id: streamId,
    gift_id: 'talent-sponsor',
    custom_amount: 10000,
    idempotency_key: idem,
  })
  assert.equal(tip.already_processed, false)
  assert.equal(tip.transaction.gross_amount, 10000)
  assert.equal(tip.transaction.platform_fee, 2000)
  assert.equal(tip.transaction.net_amount, 8000)

  // Idempotent replay credits once only
  const replay = await live.sendSupport(viewerId, {
    stream_id: streamId,
    gift_id: 'talent-sponsor',
    custom_amount: 10000,
    idempotency_key: idem,
  })
  assert.equal(replay.already_processed, true)

  // Atomic rollback on insufficient wallet balance
  await assert.rejects(
    live.sendSupport(brokeViewerId, {
      stream_id: streamId,
      gift_id: 'talent-sponsor',
      custom_amount: 1000,
      idempotency_key: randomUUID(),
    }),
    { status: 402 },
  )
  const { rows: brokeTx } = await pool.query(
    `SELECT balance FROM wallets WHERE user_id = $1`,
    [brokeViewerId],
  )
  assert.equal(Number(brokeTx[0].balance), 50)

  // Admin finance summary & audit reflect exact 20% fee and 80% talent net
  const summary = await financeReporting.financeSummary()
  assert.equal(summary.live_support.recorded, true)
  assert.equal(summary.live_support.gross_support, '10000')
  assert.equal(summary.live_support.platform_fees, '2000')
  assert.equal(summary.live_support.net_payouts, '8000')
  assert.equal(summary.live_support.default_fee_bps, 2000)

  const audit = await financeReporting.financeAudit({ stream: 'live_support' })
  assert.equal(audit.recorded, true)
  assert.equal(audit.transactions.length, 1)
  assert.equal(audit.transactions[0].fee_bps, 2000)
  assert.equal(audit.transactions[0].stream_title, 'Late Night Showcase Live')
})

test('Qualified Live discovery requires >30s active watch, respects quota, fraud rules & 30-day expiry', async () => {
  const opened = await discovery.discoveryAction(viewerId, {
    action: 'live_discovery_open',
    stream_id: streamId,
  })
  assert.ok(opened.session_id)

  // At exactly 30s (not > 30s), completion must be rejected
  await discovery.discoveryAction(viewerId, {
    action: 'live_discovery_heartbeat',
    session_id: opened.session_id,
    visible: true,
  })
  await pool.query(
    `UPDATE orbit_discovery_sessions
     SET opened_at = NOW() - INTERVAL '30 seconds',
         first_heartbeat_at = NOW() - INTERVAL '30 seconds',
         last_heartbeat_at = NOW(),
         heartbeat_count = 2
     WHERE id = $1`,
    [opened.session_id],
  )
  await assert.rejects(
    discovery.discoveryAction(viewerId, { action: 'live_discovery_complete', session_id: opened.session_id }),
    { status: 409 },
  )

  // After > 30s active watch, viewer & host earn +1 Explorer and +1 Discover (+2 Hat slots)
  await pool.query(
    `UPDATE orbit_discovery_sessions
     SET opened_at = NOW() - INTERVAL '32 seconds',
         first_heartbeat_at = NOW() - INTERVAL '31 seconds',
         last_heartbeat_at = NOW(),
         heartbeat_count = 3
     WHERE id = $1`,
    [opened.session_id],
  )
  const completed = await discovery.discoveryAction(viewerId, {
    action: 'live_discovery_complete',
    session_id: opened.session_id,
  })
  assert.equal(completed.status, 'awarded')
  assert.equal(completed.award.points, 1)
  assert.equal(completed.award.explorer.points, 1)

  const { rows: sessionRow } = await pool.query(
    `SELECT proof_kind, source_surface, hat_id, stream_id FROM orbit_discovery_sessions WHERE id = $1`,
    [opened.session_id],
  )
  assert.equal(sessionRow[0].proof_kind, 'live_watch_30s')
  assert.equal(sessionRow[0].source_surface, 'live')
  assert.equal(sessionRow[0].hat_id, null)
  assert.equal(sessionRow[0].stream_id, streamId)

  // Same viewer-host pair cannot qualify twice via another Live stream
  const second = await discovery.discoveryAction(viewerId, {
    action: 'live_discovery_open',
    stream_id: streamId,
  })
  assert.equal(second.alreadyQualified, true)

  // Hat slots increased by +2 for host
  const allowance = await milestones.hatAllowance(hostId)
  assert.equal(allowance.total, allowance.baseline + 2)

  // Fraud rule: new account (<24h) is held, not automatically awarded, and surfaced in Admin queue
  const newViewerId = randomUUID()
  await insertUser(newViewerId, 'brand_new_live_viewer', 'client', 1)
  const newOpen = await discovery.discoveryAction(newViewerId, {
    action: 'live_discovery_open',
    stream_id: streamId,
  })
  await pool.query(
    `UPDATE orbit_discovery_sessions
     SET opened_at = NOW() - INTERVAL '35 seconds',
         first_heartbeat_at = NOW() - INTERVAL '33 seconds',
         last_heartbeat_at = NOW(),
         heartbeat_count = 3
     WHERE id = $1`,
    [newOpen.session_id],
  )
  const held = await discovery.discoveryAction(newViewerId, {
    action: 'live_discovery_complete',
    session_id: newOpen.session_id,
  })
  assert.equal(held.status, 'held')
  assert.equal(held.review_required, true)

  const queue = await discovery.adminDiscoveryQueue()
  const foundInQueue = queue.cases.find((c) => c.id === newOpen.session_id)
  assert.ok(foundInQueue)
  assert.equal(foundInQueue.source_surface, 'live')
  assert.equal(foundInQueue.stream_title, 'Late Night Showcase Live')

  // Daily quota of 10/day Africa/Lagos blocks an 11th Discovery on same Lagos day
  const quotaUser = randomUUID()
  await insertUser(quotaUser, 'quota_tester_live', 'client', 120)
  for (let i = 0; i < 10; i++) {
    const otherTalent = randomUUID()
    await insertUser(otherTalent, `talent_quota_${i}`, 'talent', 120)
    const src = randomUUID()
    await pool.query(
      `INSERT INTO orbit_verified_events (actor_id, subject_id, beneficiary_id, lane, verb, source_type, source_id, points, hats_unlocked)
       VALUES ($1, $2, $2, 'talent', 'Discover', 'discovery', $3, 1, 2)`,
      [quotaUser, otherTalent, src],
    )
  }
  await assert.rejects(
    discovery.discoveryAction(quotaUser, { action: 'live_discovery_open', stream_id: streamId }),
    { status: 429 },
  )
})

test('Live Discovery respects 30-day ad eligibility expiry window in settlement preview', async () => {
  // Set up minimal ad campaign with 10 talents including hostId
  const advId = randomUUID()
  const campId = randomUUID()
  const startAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)
  const endAt = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000)
  await pool.query(`INSERT INTO ad_advertisers (id, owner_id, legal_name, status) VALUES ($1, $2, 'Live Sponsor Co', 'approved')`, [advId, adminId])
  await pool.query(`INSERT INTO ad_campaigns (id, advertiser_id, title, state, start_at, end_at, delivery_enabled) VALUES ($1, $2, '30-day Window Test', 'verifying', $3, $4, FALSE)`, [campId, advId, startAt, endAt])

  // Put viewer->host Discovery at 10 days before campaign start (within 30d window -> eligible)
  const discoverWithin = new Date(startAt.getTime() - 10 * 24 * 60 * 60 * 1000)
  await pool.query(
    `UPDATE orbit_verified_events SET created_at = $1 WHERE verb IN ('Discover','Explorer') AND actor_id = $2 AND subject_id = $3`,
    [discoverWithin, viewerId, hostId],
  )
  await pool.query(`INSERT INTO ad_talent_ad_policy (user_id, policy_version, accepted_at) VALUES ($1, 'v1-2026', $2) ON CONFLICT DO NOTHING`, [hostId, new Date(startAt.getTime() - 1000)])
  const creativeId = randomUUID()
  await pool.query(
    `INSERT INTO ad_creatives (id, campaign_id, media_type, media_url, state) VALUES ($1, $2, 'image', 'https://cdn.example.invalid/banner-live.png', 'approved')`,
    [creativeId, campId],
  )
  await pool.query(
    `INSERT INTO ad_hat_placements (campaign_id, creative_id, hat_id, state, starts_at, ends_at) VALUES ($1, $2, $3, 'expired', $4, $5)`,
    [campId, creativeId, hatId, startAt, endAt],
  )

  const previewValid = await adPreview.adminAdvertisingSettlementPreview(campId, pool)
  assert.equal(previewValid.qualified_discovery_slots, 1)

  // Move Discovery to exactly 30 elapsed days before campaign start (expired -> 0 eligible)
  const discoverExpired = new Date(startAt.getTime() - 30 * 24 * 60 * 60 * 1000)
  await pool.query(
    `UPDATE orbit_verified_events SET created_at = $1 WHERE verb IN ('Discover','Explorer') AND actor_id = $2 AND subject_id = $3`,
    [discoverExpired, viewerId, hostId],
  )
  const previewExpired = await adPreview.adminAdvertisingSettlementPreview(campId, pool)
  assert.equal(previewExpired.qualified_discovery_slots, 0)
})

test('Live Book charges 5% + 0.5% (550 bps) only once per sealed booking milestone, while standard Hat bookings remain 5%', async () => {
  // Create Live-originated booking directly on escrows (matching API route)
  const liveBookingRes = await pool.query(
    `INSERT INTO escrows (hat_id, client_id, talent_id, amount, request_kind, currency, pay_unit, agreed_at, contacts_unlocked, source_stream_id)
     VALUES ($1, $2, $3, 20000, 'booking', 'NGN', 'day', NOW(), TRUE, $4)
     RETURNING id`,
    [hatId, richClientId, hostId, streamId],
  )
  const liveEscrowId = liveBookingRes.rows[0].id

  const standardBookingRes = await pool.query(
    `INSERT INTO escrows (hat_id, client_id, talent_id, amount, request_kind, currency, pay_unit, agreed_at, contacts_unlocked)
     VALUES ($1, $2, $3, 20000, 'booking', 'NGN', 'day', NOW(), TRUE)
     RETURNING id`,
    [standardHatId, richClientId, hostId],
  )
  const stdEscrowId = standardBookingRes.rows[0].id

  // Fund & seal Live booking -> 5.5% (1100 on 20000) charged once at seal
  const liveFund = await checkout.payBookingWithWallet(richClientId, liveEscrowId, 20000)
  assert.equal(liveFund.checkout.rateBps, 550)
  assert.equal(liveFund.checkout.platformFee, 1100)
  assert.equal(liveFund.checkout.talentNet, 18900)

  // Fund & seal standard Hat booking -> 5% (1000 on 20000) charged once at seal
  const stdFund = await checkout.payBookingWithWallet(richClientId, stdEscrowId, 20000)
  assert.equal(stdFund.checkout.rateBps, 500)
  assert.equal(stdFund.checkout.platformFee, 1000)

  // Complete both QR checkpoints (30% start + 70% completion) on the Live booking
  const hostBalBefore = Number((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [hostId])).rows[0].balance)

  const startQr = await qr.issueBookingQr(richClientId, liveEscrowId, 'start')
  const startScan = await qr.redeemBookingQr(hostId, liveEscrowId, startQr.token)
  // 30% of 20000 = 6000; 5.5% of 6000 = 330 fee; net = 5670
  assert.equal(startScan.escrow.start_released_amount, 6000)

  const submitted = await lifecycle.bookingLifecycle(hostId, liveEscrowId, 'submit_delivery', {
    client_token: randomUUID(),
    expected_version: startScan.escrow.work_version,
    note: 'Acoustic set recorded and delivered.',
  })
  await lifecycle.bookingLifecycle(richClientId, liveEscrowId, 'approve_delivery', {
    client_token: randomUUID(),
    expected_version: submitted.escrow.work_version,
    note: 'Approved!',
  })

  const endQr = await qr.issueBookingQr(richClientId, liveEscrowId, 'completion')
  await qr.redeemBookingQr(hostId, liveEscrowId, endQr.token)

  const hostBalAfter = Number((await pool.query(`SELECT balance FROM wallets WHERE user_id = $1`, [hostId])).rows[0].balance)
  // Talent receives exact 18900 net across Start QR (5670) + Completion QR (13230)
  assert.equal(hostBalAfter - hostBalBefore, 18900)

  // Verify ONLY ONE gig_fee_events row was created for the sealed Live booking milestone
  const { rows: feeEvents } = await pool.query(
    `SELECT stage, rate_bps, fee_amount, gross_released FROM gig_fee_events WHERE escrow_id = $1`,
    [liveEscrowId],
  )
  assert.equal(feeEvents.length, 1)
  assert.equal(feeEvents[0].stage, 'sealed')
  assert.equal(feeEvents[0].rate_bps, 550)
  assert.equal(feeEvents[0].fee_amount, 1100)
  assert.equal(feeEvents[0].gross_released, 20000)

  // Keep reference to escrowsHandler verified import cleanly
  assert.equal(typeof escrowsHandler, 'function')
})
