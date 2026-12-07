import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

let database
let pool
let live
let retentionAds

const hostId = randomUUID()
const otherTalentId = randomUUID()
const viewerId = randomUUID()
const viewerTwoId = randomUUID()
const adminId = randomUUID()

const savedEnv = {
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
  LIVE_EXTERNAL_EXPORT_HOSTS: process.env.LIVE_EXTERNAL_EXPORT_HOSTS,
}

async function insertUser(id, username, role = 'client', isAdmin = false) {
  await pool.query(
    `INSERT INTO users (id, full_name, username, email, password_hash, role, is_admin)
     VALUES ($1, $2, $3, $4, 'hash', $5, $6)`,
    [id, username, username, `${username}@test.local`, role, isAdmin],
  )
}

async function insertStream({
  id = randomUUID(),
  talentId = hostId,
  title = 'Test Live Stream',
  category = 'Music',
  status = 'live',
  endedAtSql = null,
  replayExpiresAtSql = null,
  replayUrl = null,
  cloudinaryHlsUrl = null,
} = {}) {
  await pool.query(
    `INSERT INTO live_streams (
       id, talent_id, title, category, status, stream_path, media_status,
       started_at, ended_at, replay_expires_at, replay_url, cloudinary_hls_url
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       NOW() - INTERVAL '20 minutes',
       ${endedAtSql || 'NULL'},
       ${replayExpiresAtSql || 'NULL'},
       $8,
       $9
     )`,
    [
      id,
      talentId,
      title,
      category,
      status,
      `live-${id}`,
      status === 'ended' ? 'ended' : 'connected',
      replayUrl,
      cloudinaryHlsUrl,
    ],
  )
  return id
}

test.before(async () => {
  database = await testDatabase()
  pool = database.pool
  global.__tworldPool = pool

  const files = [
    '../db/schema.sql',
    '../db/live-support.sql',
    '../db/patch-associates-2026-10.sql',
    '../db/patch-live-interactions-2026-12.sql',
    '../db/patch-live-moderation-2026-12.sql',
    '../db/patch-live-monetization-2026-12.sql',
    '../db/patch-cloudinary-live-2026-10.sql',
    '../db/patch-live-retention-ads-2026-12.sql',
  ]
  for (const file of files) {
    await pool.query(await readFile(new URL(file, import.meta.url), 'utf8'))
  }

  live = await import('../api/_lib/live.js')
  retentionAds = await import('../api/_lib/liveRetentionAds.js')

  await insertUser(hostId, 'live_ret_host', 'talent', false)
  await insertUser(otherTalentId, 'live_ret_other', 'talent', false)
  await insertUser(viewerId, 'live_ret_viewer1', 'client', false)
  await insertUser(viewerTwoId, 'live_ret_viewer2', 'client', false)
  await insertUser(adminId, 'live_ret_admin', 'client', true)
})

test.after(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  await database?.close()
})

test('Task 11: 7-day replay window sets expiry on endStream, expires cleanly after 7 days, and rejects late exports', async () => {
  const activeEndedId = await insertStream({
    title: 'Acoustic Night',
    category: 'Music',
    status: 'live',
  })

  await live.endStream(hostId, { stream_id: activeEndedId })
  const saved = await retentionAds.saveStreamReplay(hostId, {
    stream_id: activeEndedId,
    replay_url: 'https://cdn.example.com/replays/acoustic-night.mp4',
  })
  assert.ok(saved.replay.replay_expires_at)

  const detail = await live.getStream(activeEndedId, viewerId)
  assert.equal(detail.replay.available, true)
  assert.equal(detail.replay.url, 'https://cdn.example.com/replays/acoustic-night.mp4')

  // Fails cleanly with 503 when external storage / Cloudinary is unconfigured (no mock export URLs)
  delete process.env.CLOUDINARY_CLOUD_NAME
  delete process.env.CLOUDINARY_API_KEY
  delete process.env.CLOUDINARY_API_SECRET
  delete process.env.LIVE_EXTERNAL_EXPORT_HOSTS
  await assert.rejects(
    () => retentionAds.exportStreamReplay(hostId, { stream_id: activeEndedId }),
    (err) => err.status === 503,
  )

  // Real Cloudinary external export (using injectable fetchImpl against signed POST payload)
  process.env.CLOUDINARY_CLOUD_NAME = 'chombutar_test'
  process.env.CLOUDINARY_API_KEY = 'key123'
  process.env.CLOUDINARY_API_SECRET = 'sec123'

  let capturedBody = ''
  const exported = await retentionAds.exportStreamReplay(
    hostId,
    { stream_id: activeEndedId },
    {
      fetchImpl: async (url, init) => {
        assert.match(String(url), /^https:\/\/api\.cloudinary\.com\/v1_1\/chombutar_test\/video\/upload$/)
        capturedBody = String(init.body || '')
        return {
          ok: true,
          json: async () => ({
            public_id: `chombutar_live_exports/${hostId}/exports/${activeEndedId}`,
            resource_type: 'video',
            secure_url: 'https://res.cloudinary.com/chombutar_test/video/upload/v1/exported-acoustic.mp4',
          }),
        }
      },
    },
  )
  assert.match(capturedBody, /signature=/)
  assert.equal(
    exported.export.external_export_url,
    'https://res.cloudinary.com/chombutar_test/video/upload/v1/exported-acoustic.mp4',
  )
  assert.equal(exported.export.external_export_provider, 'cloudinary')

  // Save a permanent <=60s Bento clip before replay expires
  const hatId = randomUUID()
  await pool.query(
    `INSERT INTO hats (id, user_id, role, hat_name, hat_title, username, category, rate, rate_unit, delivery_mode)
     VALUES ($1, $2, 'talent', 'Live Acoustic Set', 'Live Acoustic Set', 'live_ret_host', 'Music', 50000, 'day', 'Remote')`,
    [hatId, hostId],
  )

  await assert.rejects(
    () => retentionAds.createBentoClip(hostId, {
      stream_id: activeEndedId,
      title: 'Too long clip',
      start_seconds: 0,
      duration_seconds: 61,
    }),
    (err) => err.status === 400,
  )

  const createdClip = await retentionAds.createBentoClip(hostId, {
    stream_id: activeEndedId,
    hat_id: hatId,
    title: 'Encore Hook 45s',
    start_seconds: 120,
    duration_seconds: 45,
  })
  assert.equal(createdClip.clip.duration_seconds, 45)
  assert.equal(createdClip.clip.is_permanent, true)
  assert.equal(createdClip.clip.hat_id, hatId)

  // Fast-forward replay expiry past 7 days and run automatic retention cleanup
  await pool.query(
    `UPDATE live_streams
     SET ended_at = NOW() - INTERVAL '8 days',
         replay_expires_at = NOW() - INTERVAL '1 day'
     WHERE id = $1`,
    [activeEndedId],
  )
  const cleanup = await retentionAds.runLiveRetentionCleanup()
  assert.ok(cleanup.purged_stream_ids.includes(activeEndedId))

  const afterCleanup = await live.getStream(activeEndedId, viewerId)
  assert.equal(afterCleanup.replay.available, false)
  assert.equal(afterCleanup.replay.url, null)
  assert.ok(afterCleanup.replay.purged_at)
  // Permanent external export and permanent 60s Bento clip survive 7-day purge
  assert.equal(
    afterCleanup.replay.external_export_url,
    'https://res.cloudinary.com/chombutar_test/video/upload/v1/exported-acoustic.mp4',
  )
  assert.equal(afterCleanup.bento_clips.length, 1)
  assert.equal(afterCleanup.bento_clips[0].title, 'Encore Hook 45s')

  // Reject saving or exporting replay once the 7-day window has expired
  await assert.rejects(
    () => retentionAds.saveStreamReplay(hostId, {
      stream_id: activeEndedId,
      replay_url: 'https://cdn.example.com/replays/too-late.mp4',
    }),
    (err) => err.status === 410,
  )
  await assert.rejects(
    () => retentionAds.exportStreamReplay(hostId, { stream_id: activeEndedId }),
    (err) => err.status === 410,
  )

  // Permanent Bento clip survives even deleting the source stream row (ON DELETE SET NULL)
  await pool.query(`DELETE FROM live_streams WHERE id = $1`, [activeEndedId])
  const remainingClips = await retentionAds.listBentoClips({ talentId: hostId })
  assert.equal(remainingClips.length, 1)
  assert.equal(remainingClips[0].stream_id, null)
  assert.equal(remainingClips[0].title, 'Encore Hook 45s')
})

test('Task 11: Live advertising enforces <=15s duration, 5s skip threshold, max 1 ad per session, rotation & temporary removal', async () => {
  // Reject ad > 15s and skip_after_seconds !== 5
  await assert.rejects(
    () => retentionAds.upsertLiveAdUnit(adminId, {
      sponsor_name: 'Too Long Co',
      title: '16s Ad',
      media_type: 'video',
      media_url: 'https://cdn.example.com/ads/16s.mp4',
      duration_seconds: 16,
    }),
    (err) => err.status === 400,
  )
  await assert.rejects(
    () => retentionAds.upsertLiveAdUnit(adminId, {
      sponsor_name: 'Early Skip Co',
      title: '2s Skip Ad',
      media_type: 'video',
      media_url: 'https://cdn.example.com/ads/10s.mp4',
      duration_seconds: 10,
      skip_after_seconds: 2,
    }),
    (err) => err.status === 400,
  )

  const { ad: adOne } = await retentionAds.upsertLiveAdUnit(adminId, {
    sponsor_name: 'Lagos Beats',
    title: 'Pro Studio Monitors',
    media_type: 'video',
    media_url: 'https://cdn.example.com/ads/monitors.mp4',
    duration_seconds: 15,
    click_url: 'https://lagosbeats.example.com',
  })
  const { ad: adTwo } = await retentionAds.upsertLiveAdUnit(adminId, {
    sponsor_name: 'Naija Mic Co',
    title: 'Condenser Mic Deal',
    media_type: 'video',
    media_url: 'https://cdn.example.com/ads/mic.mp4',
    duration_seconds: 12,
  })

  const streamA = await insertStream({ title: 'Session A', category: 'Music', status: 'live' })
  const streamB = await insertStream({ title: 'Session B', category: 'Dance', status: 'live' })
  const streamC = await insertStream({ title: 'Session C', category: 'Comedy', status: 'live' })

  // Host does not receive viewer adverts
  const hostAttempt = await retentionAds.serveSessionAd(hostId, { stream_id: streamA })
  assert.equal(hostAttempt.ad, null)
  assert.equal(hostAttempt.reason, 'host_view')

  // Viewer 1 gets Ad 1 in Session A
  const serveA1 = await retentionAds.serveSessionAd(viewerId, { stream_id: streamA })
  assert.equal(serveA1.ad.id, adOne.id)
  assert.equal(serveA1.ad.skip_after_seconds, 5)
  assert.equal(serveA1.ad.can_skip, false)

  // Skip fails before 5 seconds
  await assert.rejects(
    () => retentionAds.skipSessionAd(viewerId, { stream_id: streamA }),
    (err) => err.status === 409,
  )

  // Advance started_at past 5s in PostgreSQL and verify skip succeeds
  await pool.query(
    `UPDATE live_session_ad_views
     SET started_at = NOW() - INTERVAL '6 seconds'
     WHERE stream_id = $1 AND viewer_id = $2`,
    [streamA, viewerId],
  )
  const skipped = await retentionAds.skipSessionAd(viewerId, { stream_id: streamA })
  assert.equal(skipped.skipped, true)

  // Max 1 advert per session: subsequent requests in Session A never serve another ad
  const serveA1Again = await retentionAds.serveSessionAd(viewerId, { stream_id: streamA })
  assert.equal(serveA1Again.ad, null)
  assert.equal(serveA1Again.session_capped, true)

  // Session B rotates fairly to Ad 2
  const serveB = await retentionAds.serveSessionAd(viewerId, { stream_id: streamB })
  assert.equal(serveB.ad.id, adTwo.id)
  await retentionAds.completeSessionAd(viewerId, { stream_id: streamB })

  // Temporarily remove Ad 1 with reason; history stays intact and Session C skips removed Ad 1
  const removed = await retentionAds.toggleLiveAdRemoval(adminId, {
    ad_unit_id: adOne.id,
    temporarily_removed: true,
    reason: 'Creative audio levels under review',
  })
  assert.equal(removed.ad.temporarily_removed, true)

  // Existing session impression for Ad 1 (for another viewer on Session A) also suppresses display without serving a 2nd ad
  const viewerTwoSessionA = await retentionAds.serveSessionAd(viewerTwoId, { stream_id: streamA })
  assert.equal(viewerTwoSessionA.ad, null)
  assert.equal(viewerTwoSessionA.reason, 'temporarily_removed')
  assert.equal(viewerTwoSessionA.session_capped, true)

  // Session C rotates only among active non-removed units (gets Ad 2)
  const serveC = await retentionAds.serveSessionAd(viewerTwoId, { stream_id: streamC })
  assert.equal(serveC.ad.id, adTwo.id)

  // Restore Ad 1 to rotation and verify Admin reporting metrics
  const restored = await retentionAds.toggleLiveAdRemoval(adminId, {
    ad_unit_id: adOne.id,
    temporarily_removed: false,
  })
  assert.equal(restored.ad.temporarily_removed, false)

  const adminOverview = await retentionAds.listAdminLiveAds()
  assert.equal(adminOverview.installed, true)
  const ad1Report = adminOverview.ads.find((a) => a.id === adOne.id)
  const ad2Report = adminOverview.ads.find((a) => a.id === adTwo.id)
  assert.equal(ad1Report.skips_count, 1)
  assert.equal(ad2Report.completions_count, 1)
  assert.equal(ad2Report.serve_count, 2)
})

test('Task 11: LIVE NOW discovery returns active broadcasts, excludes starting/ended rooms, and supports category, search, and active 7d replays', async () => {
  await pool.query(`DELETE FROM live_streams`)

  const liveMusic = await insertStream({
    talentId: hostId,
    title: 'Afrobeats Live Jam',
    category: 'Music',
    status: 'live',
  })
  const liveDance = await insertStream({
    talentId: otherTalentId,
    title: 'Lagos Choreography Live',
    category: 'Dance',
    status: 'reconnecting',
  })
  const startingStream = await insertStream({
    talentId: otherTalentId,
    title: 'Warming Up Backstage',
    category: 'Music',
    status: 'starting',
  })
  const activeReplay = await insertStream({
    talentId: hostId,
    title: 'Yesterday Acoustic Replay',
    category: 'Music',
    status: 'ended',
    endedAtSql: "NOW() - INTERVAL '2 days'",
    replayExpiresAtSql: "NOW() + INTERVAL '5 days'",
    replayUrl: 'https://cdn.example.com/replays/yesterday.mp4',
  })
  const expiredReplay = await insertStream({
    talentId: hostId,
    title: 'Old Expired Replay',
    category: 'Music',
    status: 'ended',
    endedAtSql: "NOW() - INTERVAL '9 days'",
    replayExpiresAtSql: "NOW() - INTERVAL '2 days'",
    replayUrl: 'https://cdn.example.com/replays/old.mp4',
  })

  const liveNow = await live.listStreams({ viewerId, filter: 'live_now' })
  assert.deepEqual(new Set(liveNow.map((r) => r.id)), new Set([liveMusic, liveDance]))
  assert.equal(await live.liveNowCount(), 2)

  const liveMusicFiltered = await live.listStreams({
    viewerId,
    filter: 'live_now',
    category: 'Music',
    q: 'Afrobeats',
  })
  assert.equal(liveMusicFiltered.length, 1)
  assert.equal(liveMusicFiltered[0].id, liveMusic)

  const replays = await live.listStreams({ viewerId, filter: 'replays' })
  assert.equal(replays.length, 1)
  assert.equal(replays[0].id, activeReplay)
  assert.equal(replays[0].replay_available, true)

  // Expired replay should have been auto-purged by runLiveRetentionCleanup during listStreams
  const { rows: purgedRows } = await pool.query(
    `SELECT replay_url, replay_purged_at FROM live_streams WHERE id = $1`,
    [expiredReplay],
  )
  assert.equal(purgedRows[0].replay_url, null)
  assert.ok(purgedRows[0].replay_purged_at)

  // Starting room appears under 'starting' / default 'all', not 'live_now'
  const allRooms = await live.listStreams({ viewerId, filter: 'all' })
  assert.ok(allRooms.some((r) => r.id === startingStream))
})
