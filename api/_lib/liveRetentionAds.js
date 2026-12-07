// Path: api/_lib/liveRetentionAds.js
// Live 7-day replay retention + automatic cleanup, Cloudinary/external storage export,
// permanent selected <=60s Bento clips, and max-1 <=15s (5s skippable, rotated, removable) Live ads.

import { createHash, randomUUID } from 'node:crypto'
import { query, getClient } from './db.js'
import { cloudinaryUploadSignature, uploadCloudCredentials } from './hatMediaUpload.js'

export const REPLAY_RETENTION_DAYS = 7
export const MAX_BENTO_CLIP_SECONDS = 60
export const MAX_LIVE_AD_DURATION_SECONDS = 15
export const LIVE_AD_SKIP_AFTER_SECONDS = 5

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ALLOWED_EXPORT_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])
const MAX_EXPORT_BYTES = 104_857_600

function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

function requireUuid(value, name = 'id') {
  const clean = String(value || '').trim()
  if (!UUID_RE.test(clean)) throw httpError(400, `A valid ${name} is required.`)
  return clean
}

function cleanText(value, max, name, { min = 1 } = {}) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim()
  if (clean.length < min) throw httpError(400, `${name} must be at least ${min} character${min === 1 ? '' : 's'}.`)
  return clean.slice(0, max)
}

function requireHttpsUrl(value, name = 'URL') {
  const raw = String(value || '').trim()
  if (!raw || raw.length > 2048) throw httpError(400, `A valid HTTPS ${name} is required.`)
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw httpError(400, `A valid HTTPS ${name} is required.`)
  }
  const host = parsed.hostname.toLowerCase()
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local') || host.endsWith('.internal')
  if (parsed.protocol !== 'https:' || isLocal) {
    throw httpError(400, `${name} must use a public HTTPS URL.`)
  }
  return parsed.toString()
}

function parseAllowedExportHosts() {
  return String(process.env.LIVE_EXTERNAL_EXPORT_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
}

function optionalCloudinaryCredentials() {
  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim()
  const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim()
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim()
  if (!cloudName || !/^[a-z0-9_-]{2,100}$/i.test(cloudName) || !apiKey || !apiSecret) return null
  return { cloudName, apiKey, apiSecret }
}

function isReplayExpired(stream) {
  if (!stream) return true
  if (stream.replay_purged_at) return true
  const now = Date.now()
  if (stream.replay_expires_at && Date.parse(stream.replay_expires_at) <= now) return true
  if (stream.ended_at && Date.parse(stream.ended_at) + REPLAY_RETENTION_DAYS * 86400_000 <= now) return true
  return false
}

export async function retentionSchemaStatus(runner = { query }) {
  const { rows } = await runner.query(`
    SELECT
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'live_streams' AND column_name = 'replay_purged_at'
      ) AS replay_columns,
      to_regclass('live_stream_export_permits') IS NOT NULL AS export_permits,
      to_regclass('live_bento_clips') IS NOT NULL AS bento_clips,
      to_regclass('live_ad_units') IS NOT NULL AS live_ads,
      to_regclass('live_session_ad_impressions') IS NOT NULL AS session_impressions,
      to_regclass('live_session_ad_views') IS NOT NULL AS session_views
  `)
  return rows[0] || {
    replay_columns: false,
    export_permits: false,
    bento_clips: false,
    live_ads: false,
    session_impressions: false,
    session_views: false,
  }
}

export async function runLiveRetentionCleanup(runner = { query }) {
  const schema = await retentionSchemaStatus(runner)
  if (!schema.replay_columns) {
    return { installed: false, purged_count: 0, purged_stream_ids: [] }
  }
  const { rows } = await runner.query(`
    UPDATE live_streams
    SET replay_url = NULL,
        replay_purged_at = NOW(),
        updated_at = NOW()
    WHERE status = 'ended'
      AND replay_purged_at IS NULL
      AND replay_expires_at IS NOT NULL
      AND replay_expires_at <= NOW()
    RETURNING id
  `)
  return {
    installed: true,
    purged_count: rows.length,
    purged_stream_ids: rows.map((r) => r.id),
  }
}

async function verifySignedLivePermit(userId, { uploadId, publicId, url, purpose, fetchImpl = fetch, client }) {
  const runner = client || { query }
  const permitUuid = requireUuid(uploadId, 'upload_id')
  const cleanPublicId = cleanText(publicId, 240, 'public_id')
  const cleanUrl = requireHttpsUrl(url, 'uploaded video URL')

  const { rows } = await runner.query(
    `SELECT id, user_id, stream_id, purpose, public_id, resource_type, declared_bytes, expires_at
     FROM live_stream_export_permits
     WHERE id = $1 AND user_id = $2 AND public_id = $3 AND purpose = $4 AND claimed_at IS NULL`,
    [permitUuid, userId, cleanPublicId, purpose],
  )
  const permit = rows[0]
  if (!permit || Date.parse(permit.expires_at) <= Date.now()) {
    throw httpError(422, 'Upload authorization has expired. Upload the video again.')
  }

  const { cloudName, apiKey, apiSecret } = uploadCloudCredentials()
  const verifyUrl = `https://api.cloudinary.com/v1_1/${cloudName}/resources/video/upload/${encodeURIComponent(permit.public_id)}`
  let response
  try {
    response = await fetchImpl(verifyUrl, {
      headers: { Authorization: 'Basic ' + Buffer.from(`${apiKey}:${apiSecret}`).toString('base64') },
      signal: AbortSignal.timeout(9000),
    })
  } catch {
    throw httpError(503, 'Could not verify uploaded video with Cloudinary. Please retry.')
  }
  if (!response?.ok) throw httpError(422, 'Cloudinary has not confirmed this video upload.')
  let asset
  try {
    asset = await response.json()
  } catch {
    throw httpError(503, 'Cloudinary verification returned an invalid response.')
  }
  if (
    asset?.public_id !== permit.public_id
    || asset?.resource_type !== 'video'
    || asset?.type !== 'upload'
    || typeof asset.secure_url !== 'string'
    || asset.secure_url !== cleanUrl
    || !asset.secure_url.startsWith(`https://res.cloudinary.com/${cloudName}/video/upload/`)
  ) {
    throw httpError(422, 'Uploaded video metadata does not match the signed permit.')
  }
  return { permit, asset }
}

export async function issueLiveExportPermit(userId, body = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.export_permits) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')

  const purpose = String(body.purpose || 'export').trim().toLowerCase()
  if (!['replay', 'bento_clip', 'export'].includes(purpose)) {
    throw httpError(400, 'Purpose must be replay, bento_clip, or export.')
  }
  const streamId = body.stream_id ? requireUuid(body.stream_id, 'stream_id') : null
  if (streamId) {
    const { rows: streamRows } = await query(`SELECT talent_id FROM live_streams WHERE id = $1`, [streamId])
    if (!streamRows[0]) throw httpError(404, 'Live stream not found.')
    if (streamRows[0].talent_id !== userId) throw httpError(403, 'Only the Live host can request an upload permit.')
  }

  const mime = String(body.mime || 'video/mp4').toLowerCase().trim()
  const bytes = Number(body.bytes)
  if (!ALLOWED_EXPORT_MIMES.has(mime) || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_EXPORT_BYTES) {
    throw httpError(400, 'Choose an MP4, WebM, or MOV video file of 100 MB or less.')
  }

  const { cloudName, apiKey, apiSecret } = uploadCloudCredentials()
  const { rows: recent } = await query(
    `SELECT COUNT(*)::int AS count FROM live_stream_export_permits
     WHERE user_id = $1 AND created_at > NOW() - INTERVAL '1 hour'`,
    [userId],
  )
  if (Number(recent[0]?.count || 0) >= 30) throw httpError(429, 'Hourly Live export upload limit reached. Try again later.')

  const permitId = randomUUID()
  const publicId = `chombutar_live_exports/${userId}/${purpose}/${permitId}`
  const timestamp = Math.floor(Date.now() / 1000)
  const params = { public_id: publicId, timestamp, overwrite: 'false' }
  const signature = cloudinaryUploadSignature(params, apiSecret)

  await query(
    `INSERT INTO live_stream_export_permits
       (id, user_id, stream_id, purpose, public_id, resource_type, declared_mime, declared_bytes)
     VALUES ($1, $2, $3, $4, $5, 'video', $6, $7)`,
    [permitId, userId, streamId, purpose, publicId, mime, bytes],
  )

  return {
    enabled: true,
    permitId,
    cloudName,
    apiKey,
    resourceType: 'video',
    signature,
    params,
  }
}

export async function saveStreamReplay(userId, body = {}, { fetchImpl = fetch } = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.replay_columns) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')
  const streamId = requireUuid(body.stream_id, 'stream_id')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    await runLiveRetentionCleanup(client)

    const { rows } = await client.query(`SELECT * FROM live_streams WHERE id = $1 FOR UPDATE`, [streamId])
    const stream = rows[0]
    if (!stream) throw httpError(404, 'Live stream not found.')
    if (stream.talent_id !== userId) throw httpError(403, 'Only the Live host can save a replay.')
    if (isReplayExpired(stream)) {
      throw httpError(410, 'The 7-day replay retention window for this Live stream has expired.')
    }

    let replayUrl
    if (body.upload_id) {
      const verified = await verifySignedLivePermit(userId, {
        uploadId: body.upload_id,
        publicId: body.public_id,
        url: body.replay_url,
        purpose: 'replay',
        fetchImpl,
        client,
      })
      replayUrl = verified.asset.secure_url
      await client.query(
        `UPDATE live_stream_export_permits SET claimed_at = NOW(), stream_id = $2 WHERE id = $1`,
        [verified.permit.id, streamId],
      )
    } else {
      replayUrl = requireHttpsUrl(body.replay_url, 'replay URL')
    }

    const { rows: updated } = await client.query(
      `UPDATE live_streams
       SET replay_url = $2,
           replay_expires_at = COALESCE(replay_expires_at, COALESCE(ended_at, NOW()) + INTERVAL '7 days'),
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, replay_url, replay_expires_at, replay_purged_at`,
      [streamId, replayUrl],
    )
    await client.query('COMMIT')
    return { replay: updated[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function exportStreamReplay(userId, body = {}, { fetchImpl = fetch } = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.replay_columns) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')
  const streamId = requireUuid(body.stream_id, 'stream_id')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    await runLiveRetentionCleanup(client)

    const { rows } = await client.query(`SELECT * FROM live_streams WHERE id = $1 FOR UPDATE`, [streamId])
    const stream = rows[0]
    if (!stream) throw httpError(404, 'Live stream not found.')
    if (stream.talent_id !== userId) throw httpError(403, 'Only the Live host can export this session.')
    if (isReplayExpired(stream)) {
      throw httpError(410, 'This Live replay has expired after 7 days and can no longer be exported.')
    }

    let exportUrl = null
    let exportPublicId = null
    let exportProvider = null

    if (body.upload_id) {
      const verified = await verifySignedLivePermit(userId, {
        uploadId: body.upload_id,
        publicId: body.public_id,
        url: body.external_url || body.url,
        purpose: 'export',
        fetchImpl,
        client,
      })
      exportUrl = verified.asset.secure_url
      exportPublicId = verified.asset.public_id
      exportProvider = 'cloudinary'
      await client.query(
        `UPDATE live_stream_export_permits SET claimed_at = NOW(), stream_id = $2 WHERE id = $1`,
        [verified.permit.id, streamId],
      )
    } else {
      const cloudinary = optionalCloudinaryCredentials()
      const allowedHosts = parseAllowedExportHosts()
      const sourceCandidate = body.source_url || stream.replay_url || stream.cloudinary_hls_url

      if (cloudinary && sourceCandidate) {
        const cleanSource = requireHttpsUrl(sourceCandidate, 'source replay URL')
        const publicId = `chombutar_live_exports/${userId}/exports/${streamId}-${Date.now()}`
        const timestamp = Math.floor(Date.now() / 1000)
        const signature = cloudinaryUploadSignature({ overwrite: 'true', public_id: publicId, timestamp }, cloudinary.apiSecret)
        const payload = new URLSearchParams({
          file: cleanSource,
          public_id: publicId,
          overwrite: 'true',
          timestamp: String(timestamp),
          api_key: cloudinary.apiKey,
          signature,
        })

        let response
        try {
          response = await fetchImpl(`https://api.cloudinary.com/v1_1/${cloudinary.cloudName}/video/upload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: payload.toString(),
            signal: AbortSignal.timeout(15000),
          })
        } catch {
          throw httpError(503, 'External storage export request to Cloudinary timed out. Please retry.')
        }
        const uploaded = await response.json().catch(() => ({}))
        if (!response.ok || typeof uploaded?.secure_url !== 'string' || !uploaded.secure_url.startsWith(`https://res.cloudinary.com/${cloudinary.cloudName}/video/upload/`)) {
          throw httpError(502, uploaded?.error?.message || 'Cloudinary rejected the external export upload.')
        }
        exportUrl = uploaded.secure_url
        exportPublicId = uploaded.public_id || publicId
        exportProvider = 'cloudinary'
      } else if (allowedHosts.length && body.external_url) {
        const cleanExternal = requireHttpsUrl(body.external_url, 'external storage URL')
        const host = new URL(cleanExternal).hostname.toLowerCase()
        if (!allowedHosts.includes(host)) {
          throw httpError(400, 'External export URL host is not in the configured external storage allowlist.')
        }
        exportUrl = cleanExternal
        exportPublicId = body.public_id ? String(body.public_id).slice(0, 240) : null
        exportProvider = 'external_storage'
      } else if (!cloudinary && !allowedHosts.length) {
        throw httpError(503, 'External storage export is unavailable until Cloudinary or external storage credentials are configured.')
      } else {
        throw httpError(409, 'This stream does not have a recorded replay URL to export yet.')
      }
    }

    const { rows: updated } = await client.query(
      `UPDATE live_streams
       SET external_export_url = $2,
           external_export_public_id = $3,
           external_export_provider = $4,
           external_exported_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, external_export_url, external_export_public_id, external_export_provider, external_exported_at, replay_expires_at`,
      [streamId, exportUrl, exportPublicId, exportProvider],
    )
    await client.query('COMMIT')
    return { export: updated[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function createBentoClip(userId, body = {}, { fetchImpl = fetch } = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.bento_clips) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')

  const streamId = requireUuid(body.stream_id, 'stream_id')
  const title = cleanText(body.title, 120, 'Bento clip title')
  const startSeconds = body.start_seconds === undefined || body.start_seconds === '' ? 0 : Number(body.start_seconds)
  const durationSeconds = Number(body.duration_seconds)

  if (!Number.isInteger(startSeconds) || startSeconds < 0 || startSeconds > 86400) {
    throw httpError(400, 'Clip start offset must be zero or positive whole seconds.')
  }
  if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > MAX_BENTO_CLIP_SECONDS) {
    throw httpError(400, `Bento clips are limited to a maximum of ${MAX_BENTO_CLIP_SECONDS} seconds.`)
  }

  const hatId = body.hat_id ? requireUuid(body.hat_id, 'hat_id') : null

  const client = await getClient()
  try {
    await client.query('BEGIN')
    await runLiveRetentionCleanup(client)

    const { rows: streamRows } = await client.query(`SELECT * FROM live_streams WHERE id = $1`, [streamId])
    const stream = streamRows[0]
    if (!stream) throw httpError(404, 'Live stream not found.')
    if (stream.talent_id !== userId) throw httpError(403, 'Only the Live host can save permanent Bento clips.')

    if (hatId) {
      const { rows: hatRows } = await client.query(`SELECT id, user_id FROM hats WHERE id = $1`, [hatId])
      if (!hatRows[0]) throw httpError(404, 'Selected Hat was not found.')
      if (hatRows[0].user_id !== userId) throw httpError(403, 'You can only attach a Bento clip to your own Hat.')
    }

    let clipUrl = null
    let clipPublicId = body.public_id ? String(body.public_id).trim().slice(0, 240) : null

    if (body.upload_id) {
      const verified = await verifySignedLivePermit(userId, {
        uploadId: body.upload_id,
        publicId: body.public_id,
        url: body.clip_url,
        purpose: 'bento_clip',
        fetchImpl,
        client,
      })
      clipUrl = verified.asset.secure_url
      clipPublicId = verified.asset.public_id
      await client.query(
        `UPDATE live_stream_export_permits SET claimed_at = NOW(), stream_id = $2 WHERE id = $1`,
        [verified.permit.id, streamId],
      )
    } else if (body.clip_url) {
      clipUrl = requireHttpsUrl(body.clip_url, 'clip URL')
    } else {
      const activeReplay = !stream.replay_purged_at && !isReplayExpired(stream)
        ? (stream.replay_url || stream.cloudinary_hls_url)
        : null
      clipUrl = stream.external_export_url || activeReplay
      if (!clipUrl) {
        throw httpError(409, 'No active 7-day replay or external export video is available to create a Bento clip.')
      }
      if (!clipPublicId && stream.external_export_public_id) {
        clipPublicId = stream.external_export_public_id
      }
    }

    const { rows: inserted } = await client.query(
      `INSERT INTO live_bento_clips
         (stream_id, talent_id, hat_id, title, clip_url, public_id, start_seconds, duration_seconds, source_stream_title, is_permanent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)
       RETURNING *`,
      [streamId, userId, hatId, title, clipUrl, clipPublicId, startSeconds, durationSeconds, stream.title],
    )
    await client.query('COMMIT')
    return { clip: inserted[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function listBentoClips({ talentId = null, hatId = null, streamId = null } = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.bento_clips) return []

  const where = []
  const params = []
  if (talentId) {
    params.push(requireUuid(talentId, 'talent_id'))
    where.push(`c.talent_id = $${params.length}`)
  }
  if (hatId) {
    params.push(requireUuid(hatId, 'hat_id'))
    where.push(`c.hat_id = $${params.length}`)
  }
  if (streamId) {
    params.push(requireUuid(streamId, 'stream_id'))
    where.push(`c.stream_id = $${params.length}`)
  }

  const { rows } = await query(
    `SELECT c.id, c.stream_id, c.talent_id, c.hat_id, c.title, c.clip_url, c.public_id,
            c.start_seconds, c.duration_seconds, c.source_stream_title, c.is_permanent, c.created_at,
            u.username, u.full_name, u.avatar_url, u.role, u.company_suffix,
            h.hat_title
     FROM live_bento_clips c
     JOIN users u ON u.id = c.talent_id
     LEFT JOIN hats h ON h.id = c.hat_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY c.created_at DESC
     LIMIT 60`,
    params,
  )
  return rows
}

export async function deleteBentoClip(userId, body = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.bento_clips) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')
  const clipId = requireUuid(body.clip_id, 'clip_id')

  const { rowCount } = await query(
    `DELETE FROM live_bento_clips WHERE id = $1 AND talent_id = $2`,
    [clipId, userId],
  )
  if (rowCount === 0) throw httpError(404, 'Bento clip not found.')
  return { deleted: true, clip_id: clipId }
}

function publicAdUnit(unit) {
  return {
    id: unit.id,
    sponsor_name: unit.sponsor_name,
    title: unit.title,
    media_type: unit.media_type,
    media_url: unit.media_url,
    caption: unit.caption,
    click_url: unit.click_url,
    duration_seconds: Number(unit.duration_seconds),
    skip_after_seconds: LIVE_AD_SKIP_AFTER_SECONDS,
  }
}

export async function upsertLiveAdUnit(adminId, body = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.live_ads) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')

  const adId = body.id ? requireUuid(body.id, 'ad_unit_id') : null
  const sponsorName = cleanText(body.sponsor_name, 180, 'Sponsor name', { min: 2 })
  const title = cleanText(body.title, 180, 'Advert title', { min: 2 })
  const mediaType = String(body.media_type || 'video').trim().toLowerCase()
  if (!['video', 'image'].includes(mediaType)) throw httpError(400, 'Advert media type must be video or image.')
  const mediaUrl = requireHttpsUrl(body.media_url, 'advert media URL')
  const caption = body.caption ? String(body.caption).trim().slice(0, 300) : ''
  const clickUrl = body.click_url ? requireHttpsUrl(body.click_url, 'advert destination URL') : null
  const durationSeconds = Number(body.duration_seconds)
  if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > MAX_LIVE_AD_DURATION_SECONDS) {
    throw httpError(400, `Live adverts cannot exceed ${MAX_LIVE_AD_DURATION_SECONDS} seconds.`)
  }
  if (body.skip_after_seconds !== undefined && Number(body.skip_after_seconds) !== LIVE_AD_SKIP_AFTER_SECONDS) {
    throw httpError(400, `Live adverts must become skippable after ${LIVE_AD_SKIP_AFTER_SECONDS} seconds.`)
  }
  const active = body.active === undefined ? true : Boolean(body.active)
  const campaignId = body.campaign_id ? requireUuid(body.campaign_id, 'campaign_id') : null
  const creativeId = body.creative_id ? requireUuid(body.creative_id, 'creative_id') : null

  const client = await getClient()
  try {
    await client.query('BEGIN')
    let unit
    if (adId) {
      const { rows } = await client.query(
        `UPDATE live_ad_units
         SET campaign_id = COALESCE($2, campaign_id),
             creative_id = COALESCE($3, creative_id),
             sponsor_name = $4,
             title = $5,
             media_type = $6,
             media_url = $7,
             caption = $8,
             click_url = $9,
             duration_seconds = $10,
             skip_after_seconds = 5,
             active = $11,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [adId, campaignId, creativeId, sponsorName, title, mediaType, mediaUrl, caption, clickUrl, durationSeconds, active],
      )
      if (!rows[0]) throw httpError(404, 'Live advert not found.')
      unit = rows[0]
    } else {
      const { rows } = await client.query(
        `INSERT INTO live_ad_units
           (campaign_id, creative_id, sponsor_name, title, media_type, media_url, caption, click_url,
            duration_seconds, skip_after_seconds, active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 5, $10, $11)
         RETURNING *`,
        [campaignId, creativeId, sponsorName, title, mediaType, mediaUrl, caption, clickUrl, durationSeconds, active, adminId],
      )
      unit = rows[0]
    }
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
       VALUES ($1, 'upsert_live_ad', 'live_ad_unit', $2, $3::jsonb)`,
      [adminId, unit.id, JSON.stringify({ title, duration_seconds: durationSeconds, active })],
    )
    await client.query('COMMIT')
    return { ad: unit }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function toggleLiveAdRemoval(adminId, body = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.live_ads) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')

  const adId = requireUuid(body.ad_unit_id || body.id, 'ad_unit_id')
  const remove = Boolean(body.temporarily_removed)
  let reason = null
  if (remove) {
    reason = cleanText(body.reason || body.removed_reason, 400, 'Removal reason', { min: 5 })
  }

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `UPDATE live_ad_units
       SET temporarily_removed = $2::boolean,
           removed_at = CASE WHEN $2::boolean THEN NOW() ELSE NULL END,
           removed_by = CASE WHEN $2::boolean THEN $3::uuid ELSE NULL END,
           removed_reason = CASE WHEN $2::boolean THEN $4::text ELSE NULL END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [adId, remove, adminId, reason],
    )
    if (!rows[0]) throw httpError(404, 'Live advert not found.')
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
       VALUES ($1, 'toggle_live_ad_removal', 'live_ad_unit', $2, $3::jsonb)`,
      [adminId, adId, JSON.stringify({ temporarily_removed: remove, reason })],
    )
    await client.query('COMMIT')
    return { ad: rows[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function listAdminLiveAds() {
  const schema = await retentionSchemaStatus()
  if (!schema.live_ads || !schema.replay_columns || !schema.bento_clips) {
    return { installed: false, ads: [], retention: { active_replays: 0, purged_replays: 0, exported_streams: 0, permanent_bento_clips: 0 } }
  }

  const [{ rows: ads }, { rows: retentionRows }] = await Promise.all([
    query(`
      SELECT a.*,
             (SELECT COUNT(*)::int FROM live_session_ad_impressions i WHERE i.ad_unit_id = a.id) AS session_impressions,
             (SELECT COUNT(*)::int FROM live_session_ad_views v WHERE v.ad_unit_id = a.id AND v.skipped_at IS NOT NULL) AS skips_count,
             (SELECT COUNT(*)::int FROM live_session_ad_views v WHERE v.ad_unit_id = a.id AND v.completed_at IS NOT NULL) AS completions_count
      FROM live_ad_units a
      ORDER BY a.temporarily_removed ASC, a.last_served_at ASC NULLS FIRST, a.created_at DESC
      LIMIT 100
    `),
    query(`
      SELECT
        (SELECT COUNT(*)::int FROM live_streams
         WHERE status = 'ended' AND replay_purged_at IS NULL
           AND (replay_url IS NOT NULL OR external_export_url IS NOT NULL OR cloudinary_hls_url IS NOT NULL)
           AND COALESCE(replay_expires_at, ended_at + INTERVAL '7 days') > NOW()) AS active_replays,
        (SELECT COUNT(*)::int FROM live_streams WHERE replay_purged_at IS NOT NULL) AS purged_replays,
        (SELECT COUNT(*)::int FROM live_streams WHERE external_export_url IS NOT NULL) AS exported_streams,
        (SELECT COUNT(*)::int FROM live_bento_clips WHERE is_permanent = TRUE) AS permanent_bento_clips
    `),
  ])
  return {
    installed: true,
    ads,
    retention: retentionRows[0] || { active_replays: 0, purged_replays: 0, exported_streams: 0, permanent_bento_clips: 0 },
  }
}

export async function serveSessionAd(viewerId, body = {}) {
  const streamId = requireUuid(body.stream_id, 'stream_id')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const schema = await retentionSchemaStatus(client)
    if (!schema.live_ads || !schema.session_impressions || !schema.session_views) {
      await client.query('COMMIT')
      return { ad: null, reason: 'not_installed', session_capped: false }
    }

    const { rows: streamRows } = await client.query(
      `SELECT id, talent_id, status FROM live_streams WHERE id = $1`,
      [streamId],
    )
    const stream = streamRows[0]
    if (!stream) throw httpError(404, 'Live stream not found.')
    if (stream.talent_id === viewerId) {
      await client.query('COMMIT')
      return { ad: null, reason: 'host_view', session_capped: false }
    }
    if (!['starting', 'live', 'reconnecting'].includes(stream.status)) {
      await client.query('COMMIT')
      return { ad: null, reason: 'stream_not_live', session_capped: false }
    }

    const { rows: impressionRows } = await client.query(
      `SELECT ad_unit_id, assigned_at FROM live_session_ad_impressions WHERE stream_id = $1 FOR SHARE`,
      [streamId],
    )

    let unit = null
    if (impressionRows[0]) {
      const { rows: unitRows } = await client.query(
        `SELECT * FROM live_ad_units WHERE id = $1`,
        [impressionRows[0].ad_unit_id],
      )
      unit = unitRows[0] || null
      if (!unit || !unit.active || unit.temporarily_removed) {
        await client.query('COMMIT')
        return { ad: null, reason: 'temporarily_removed', session_capped: true }
      }
    } else {
      const { rows: candidateRows } = await client.query(
        `SELECT * FROM live_ad_units
         WHERE active = TRUE
           AND temporarily_removed = FALSE
           AND duration_seconds BETWEEN 1 AND $1
         ORDER BY last_served_at ASC NULLS FIRST, serve_count ASC, created_at ASC, id ASC
         FOR UPDATE
         LIMIT 1`,
        [MAX_LIVE_AD_DURATION_SECONDS],
      )
      const candidate = candidateRows[0]
      if (!candidate) {
        await client.query('COMMIT')
        return { ad: null, reason: 'no_active_ads', session_capped: false }
      }

      const { rowCount: wonSession } = await client.query(
        `INSERT INTO live_session_ad_impressions (stream_id, ad_unit_id)
         VALUES ($1, $2)
         ON CONFLICT (stream_id) DO NOTHING`,
        [streamId, candidate.id],
      )
      if (wonSession === 1) {
        unit = candidate
        await client.query(
          `UPDATE live_ad_units
           SET serve_count = serve_count + 1,
               last_served_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [unit.id],
        )
      } else {
        const { rows: winnerImpression } = await client.query(
          `SELECT ad_unit_id FROM live_session_ad_impressions WHERE stream_id = $1`,
          [streamId],
        )
        const { rows: winnerUnit } = await client.query(
          `SELECT * FROM live_ad_units WHERE id = $1`,
          [winnerImpression[0]?.ad_unit_id],
        )
        unit = winnerUnit[0] || null
        if (!unit || !unit.active || unit.temporarily_removed) {
          await client.query('COMMIT')
          return { ad: null, reason: 'temporarily_removed', session_capped: true }
        }
      }
    }

    await client.query(
      `INSERT INTO live_session_ad_views (stream_id, viewer_id, ad_unit_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (stream_id, viewer_id) DO NOTHING`,
      [streamId, viewerId, unit.id],
    )
    const { rows: viewRows } = await client.query(
      `SELECT started_at, skipped_at, completed_at,
              EXTRACT(EPOCH FROM (NOW() - started_at))::float8 AS elapsed_seconds
       FROM live_session_ad_views
       WHERE stream_id = $1 AND viewer_id = $2`,
      [streamId, viewerId],
    )
    const view = viewRows[0]
    if (view?.skipped_at || view?.completed_at) {
      await client.query('COMMIT')
      return { ad: null, reason: 'already_dismissed', session_capped: true }
    }

    const elapsedSeconds = Math.max(0, Number(view?.elapsed_seconds || 0))
    const canSkip = elapsedSeconds >= LIVE_AD_SKIP_AFTER_SECONDS
    await client.query('COMMIT')
    return {
      ad: {
        ...publicAdUnit(unit),
        started_at: view.started_at,
        elapsed_seconds: elapsedSeconds,
        can_skip: canSkip,
        skip_remaining_seconds: Math.max(0, Math.ceil(LIVE_AD_SKIP_AFTER_SECONDS - elapsedSeconds)),
      },
      session_capped: true,
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function skipSessionAd(viewerId, body = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.session_views) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')
  const streamId = requireUuid(body.stream_id, 'stream_id')

  const { rows } = await query(
    `SELECT stream_id, viewer_id, ad_unit_id, started_at, skipped_at, completed_at,
            EXTRACT(EPOCH FROM (NOW() - started_at))::float8 AS elapsed_seconds
     FROM live_session_ad_views
     WHERE stream_id = $1 AND viewer_id = $2`,
    [streamId, viewerId],
  )
  const view = rows[0]
  if (!view) throw httpError(404, 'No active session advert found to skip.')
  if (view.skipped_at || view.completed_at) {
    return { skipped: true, already_processed: true, skipped_at: view.skipped_at || view.completed_at }
  }
  const elapsed = Number(view.elapsed_seconds || 0)
  if (elapsed < LIVE_AD_SKIP_AFTER_SECONDS) {
    throw httpError(409, `You can skip this advert after ${LIVE_AD_SKIP_AFTER_SECONDS} seconds.`)
  }
  const { rows: updated } = await query(
    `UPDATE live_session_ad_views
     SET skipped_at = NOW()
     WHERE stream_id = $1 AND viewer_id = $2
     RETURNING skipped_at`,
    [streamId, viewerId],
  )
  return { skipped: true, skipped_at: updated[0]?.skipped_at }
}

export async function completeSessionAd(viewerId, body = {}) {
  const schema = await retentionSchemaStatus()
  if (!schema.session_views) throw httpError(503, 'Apply the Live retention & advertising migration in Admin first.')
  const streamId = requireUuid(body.stream_id, 'stream_id')

  const { rows } = await query(
    `UPDATE live_session_ad_views
     SET completed_at = COALESCE(completed_at, NOW())
     WHERE stream_id = $1 AND viewer_id = $2
     RETURNING completed_at`,
    [streamId, viewerId],
  )
  if (!rows[0]) throw httpError(404, 'No session advert view found to complete.')
  return { completed: true, completed_at: rows[0].completed_at }
}

// Re-export sha256 helper cleanly if callers inspect checksums
export function sha256Hex(value) {
  return createHash('sha256').update(String(value || '')).digest('hex')
}
