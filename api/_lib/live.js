// Path: api/_lib/live.js
// ChombuTar Live: Cloudinary RTMP/HLS or MediaMTX WHIP/HLS, plus wallet Talent Support.

import crypto from 'node:crypto'
import { query, getClient } from './db.js'
import { creditWallet, debitWallet } from './wallet.js'
import { notifyUser } from './notifications.js'
import { buildLiveMediaEndpoints, getLiveMediaMode, publicLiveMediaEndpoints, resolveLiveMediaAvailability, streamPathForId } from './liveMedia.js'
import { emitLiveEvent } from './liveRealtime.js'
import {resolveBroadcastAvailability} from './liveTransport.js'
import {createCloudinaryLive,getCloudinaryLive,idleCloudinaryLive,deleteCloudinaryLive} from './cloudinaryLive.js'
import {createLivekitRoom,deleteLivekitRoom,isLivekitStream,livekitHostPublishing,livekitJoinCredentials,livekitRoomName} from './livekitCloud.js'
import {isPlatformStream,createPlatformStream,expirePlatformStreams,clearPlatformSegments} from './platformLive.js'
import { associatesAction } from './associates.js'
import { assertInquireAllowed, assertLiveBroadcastAllowed } from './liveModeration.js'
import { buildLiveSessionContext, PRIVATE_LIVE_EMOJIS } from '../../shared/liveSessionContext.js'
import { LIVE_TIP_FEE_BPS, percentageFee } from '../../shared/monetization.js'
import { listBentoClips, retentionSchemaStatus, runLiveRetentionCleanup } from './liveRetentionAds.js'
import { listLiveChatMessages } from './liveChat.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ALLOWED_STATES = new Set(['scheduled', 'starting', 'live', 'reconnecting', 'ended', 'failed'])
const PUBLISH_STATES = new Set(['starting', 'live', 'reconnecting'])
const SHARE_METHODS = new Set(['native', 'link'])
const PRIVATE_EMOJI_SET = new Set(PRIVATE_LIVE_EMOJIS)

export function liveError(status, message) {
  return Object.assign(new Error(message), { status })
}

function requireUuid(value, name = 'id') {
  const clean = String(value || '').trim()
  if (!UUID_RE.test(clean)) throw liveError(400, `A valid ${name} is required.`)
  return clean
}

function cleanText(value, max, name) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim()
  if (!clean) throw liveError(400, `${name} is required.`)
  return clean.slice(0, max)
}

function feeBps() {
  const configured = process.env.LIVE_PLATFORM_FEE_BPS
  if (configured === undefined || configured === '') return LIVE_TIP_FEE_BPS
  const raw = Number(configured)
  return Number.isInteger(raw) && raw >= 0 && raw <= 5000 ? raw : LIVE_TIP_FEE_BPS
}

function calculateFee(gross) {
  const rateBps = feeBps()
  const platformFee = percentageFee(gross, rateBps)
  return { gross, platformFee, net: gross - platformFee, rateBps }
}

function hashPublishToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest()
}

function safeTokenMatch(token, expectedHex) {
  if (!token || !expectedHex) return false
  let expected
  try { expected = Buffer.from(expectedHex, 'hex') } catch { return false }
  const actual = hashPublishToken(token)
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

function publicStream(row) {
  if (!row) return null
  const { publish_token_hash: _publishTokenHash, ...safe } = row
  const mediaMode = isPlatformStream(row) ? 'platform' : isLivekitStream(row) ? 'livekit'
    : row.cloudinary_stream_id ? 'cloudinary'
    : row.media_status === 'fallback' ? 'fallback' : getLiveMediaMode()
  const endpoints = mediaMode==='cloudinary'
    ? {hlsUrl:row.cloudinary_hls_url}
    : mediaMode==='mediamtx'&&row.stream_path
      ?publicLiveMediaEndpoints(row.stream_path):{hlsUrl:null}
  return {...safe,media_mode:mediaMode,hls_url:endpoints.hlsUrl||null}
}

async function activeGiftCatalogue(client = null) {
  const runner = client || { query }
  const { rows } = await runner.query(
    `SELECT id, name, description, amount, icon, animation, active, custom_amount, sort_order
     FROM live_gift_catalogue WHERE active = true ORDER BY sort_order, amount NULLS LAST, name`,
  )
  return rows
}

async function viewerCount(streamId, client = null) {
  const runner = client || { query }
  const { rows } = await runner.query(
    `SELECT COUNT(*)::int AS count FROM live_viewers
     WHERE stream_id = $1 AND last_seen_at > NOW() - INTERVAL '35 seconds'`,
    [streamId],
  )
  return rows[0]?.count || 0
}

async function getInteractionCapabilities() {
  const { rows } = await query(`
    SELECT
      to_regclass('live_stream_shares') IS NOT NULL AS shares,
      to_regclass('live_private_emojis') IS NOT NULL AS emojis,
      to_regclass('live_private_inquiries') IS NOT NULL AS inquiries,
      to_regclass('subscriber_follows') IS NOT NULL AS follows,
      to_regclass('associate_links') IS NOT NULL AS associates,
      to_regclass('stage_competitions') IS NOT NULL AS competitions,
      to_regclass('stage_competition_entrants') IS NOT NULL AS entrants
  `)
  return rows[0] || {}
}

async function checkNotBlocked(userA, userB, runner = { query }) {
  if (!userA || !userB || userA === userB) return
  const { rows: meta } = await runner.query(`SELECT to_regclass('associate_links') IS NOT NULL AS has_links`)
  if (!meta[0]?.has_links) return
  const { rows } = await runner.query(
    `SELECT 1 FROM associate_links
     WHERE member_low = LEAST($1::uuid, $2::uuid)
       AND member_high = GREATEST($1::uuid, $2::uuid)
       AND status = 'blocked'
     LIMIT 1`,
    [userA, userB],
  )
  if (rows.length) throw liveError(403, 'You cannot send private interactions to this user.')
}

async function loadHostContext(stream, caps) {
  const hatsPromise = query(
    `SELECT id, hat_title, category, role, is_verified, price_type, rate, price_min, price_max,
            price_negotiable, rate_unit, rate_unit_custom, currency, delivery_mode, motto, created_at
     FROM hats
     WHERE user_id = $1 AND active = true AND role = 'talent'
     ORDER BY (LOWER(category) = LOWER($2)) DESC, is_verified DESC, created_at DESC
     LIMIT 12`,
    [stream.talent_id, stream.category || ''],
  )
  const compPromise = (caps.competitions && caps.entrants)
    ? query(
        `SELECT c.id, c.title, c.category, c.status
         FROM stage_competition_entrants e
         JOIN stage_competitions c ON c.id = e.competition_id
         WHERE e.stream_id = $1 AND c.status IN ('registration', 'live')
         ORDER BY c.started_at DESC NULLS LAST, c.created_at DESC
         LIMIT 1`,
        [stream.id],
      )
    : Promise.resolve({ rows: [] })
  const [{ rows: hostHats }, { rows: compRows }] = await Promise.all([hatsPromise, compPromise])
  const competition = compRows[0] || null
  const context = buildLiveSessionContext({ stream, hostHats, competition })
  return { hostHats, competition, ...context }
}

async function mapStream(row, viewerId) {
  if (!row) return null
  const [{ rows: likeRows }, count] = await Promise.all([
    query(`SELECT COUNT(*)::int AS count, BOOL_OR(user_id = $2) AS liked_by_me FROM live_stream_likes WHERE stream_id = $1`, [row.id, viewerId || null]),
    viewerCount(row.id),
  ])
  const expiredOrPurged = Boolean(row.replay_purged_at)
    || (row.replay_expires_at && Date.parse(row.replay_expires_at) <= Date.now())
  const replayUrl = row.status === 'ended' && !expiredOrPurged
    ? (row.replay_url || row.cloudinary_hls_url || null)
    : null
  return {
    ...publicStream(row),
    replay_url: replayUrl,
    replay_available: Boolean(replayUrl),
    replay_expires_at: row.replay_expires_at || null,
    replay_purged_at: row.replay_purged_at || null,
    external_export_url: row.external_export_url || null,
    external_export_provider: row.external_export_provider || null,
    external_exported_at: row.external_exported_at || null,
    bento_clip_count: Number(row.bento_clip_count || 0),
    viewer_count: count,
    likes: likeRows[0]?.count || 0,
    liked_by_me: Boolean(likeRows[0]?.liked_by_me),
    is_owner: Boolean(viewerId && viewerId === row.talent_id),
  }
}

export async function liveNowCount() {
  const { rows } = await query(
    `SELECT COUNT(*)::int AS count FROM live_streams
     WHERE status IN ('live', 'reconnecting')
       AND media_status IS DISTINCT FROM 'fallback'`,
  )
  return Number(rows[0]?.count || 0)
}

export async function listStreams({ viewerId, status, filter, category, q } = {}) {
  await expirePlatformStreams()
  await runLiveRetentionCleanup().catch(() => {})
  const schema = await retentionSchemaStatus()
  const params = []
  const where = []
  const cleanFilter = String(filter || '').trim().toLowerCase()

  if (cleanFilter === 'live_now') {
    where.push(`ls.status IN ('live', 'reconnecting')`)
  } else if (cleanFilter === 'starting') {
    where.push(`ls.status IN ('scheduled', 'starting')`)
  } else if (cleanFilter === 'replays') {
    if (schema.replay_columns) {
      where.push(`ls.status = 'ended' AND ls.replay_purged_at IS NULL AND COALESCE(ls.replay_expires_at, ls.ended_at + INTERVAL '7 days') > NOW() AND (ls.replay_url IS NOT NULL OR ls.external_export_url IS NOT NULL OR ls.cloudinary_hls_url IS NOT NULL)`)
    } else {
      where.push('1 = 0')
    }
  } else if (status && ALLOWED_STATES.has(status)) {
    params.push(status)
    where.push(`ls.status = $${params.length}`)
  } else {
    where.push(`ls.status IN ('scheduled','starting','live','reconnecting')`)
  }

  const cleanCategory = String(category || '').trim()
  if (cleanCategory && cleanCategory.toLowerCase() !== 'all') {
    params.push(cleanCategory)
    where.push(`LOWER(ls.category) = LOWER($${params.length})`)
  }

  const cleanQuery = String(q || '').trim().slice(0, 80)
  if (cleanQuery) {
    params.push(`%${cleanQuery}%`)
    where.push(`(ls.title ILIKE $${params.length} OR ls.category ILIKE $${params.length} OR u.username ILIKE $${params.length} OR COALESCE(u.full_name, '') ILIKE $${params.length})`)
  }

  // Historical fallback rooms do not deliver video to viewers.
  where.push("ls.media_status IS DISTINCT FROM 'fallback'")
  const bentoSelect = schema.bento_clips
    ? `(SELECT COUNT(*)::int FROM live_bento_clips bc WHERE bc.stream_id = ls.id) AS bento_clip_count`
    : `0 AS bento_clip_count`
  const orderSql = cleanFilter === 'replays'
    ? `ls.ended_at DESC NULLS LAST, ls.created_at DESC`
    : `CASE ls.status WHEN 'live' THEN 0 WHEN 'reconnecting' THEN 1 WHEN 'starting' THEN 2 ELSE 3 END, ls.started_at DESC NULLS LAST, ls.created_at DESC`

  const fetchRows = () => query(
    `SELECT ls.*, u.username, u.full_name, u.avatar_url, u.role, u.company_suffix, ${bentoSelect}
     FROM live_streams ls JOIN users u ON u.id = ls.talent_id
     WHERE ${where.join(' AND ')}
     ORDER BY ${orderSql}
     LIMIT 60`,
    params,
  )
  let { rows } = await fetchRows()
  // An abandoned phone tab must not appear LIVE indefinitely in the directory.
  // Provider checks are independently throttled to 15s via Postgres.
  if (rows.some(isLivekitStream)) {
    await Promise.all(rows.filter(isLivekitStream).slice(0, 12)
      .map((item) => refreshLivekitStream(item.id)))
    ;({ rows } = await fetchRows())
  }
  return Promise.all(rows.map((row) => mapStream(row, viewerId)))
}

export async function getStream(streamId, viewerId) {
  streamId = requireUuid(streamId, 'stream_id')
  await expirePlatformStreams()
  await runLiveRetentionCleanup().catch(() => {})
  await refreshCloudinaryLive(streamId)
  await refreshLivekitStream(streamId)
  const { rows } = await query(
    `SELECT ls.*, u.username, u.full_name, u.avatar_url, u.role, u.company_suffix
     FROM live_streams ls JOIN users u ON u.id = ls.talent_id WHERE ls.id = $1`,
    [streamId],
  )
  if (!rows[0]) throw liveError(404, 'Live stream not found.')
  const stream = await mapStream(rows[0], viewerId)

  const caps = await getInteractionCapabilities()
  const isOwner = stream.is_owner

  const [gifts, support, top, earnings, breakdown, today, hostContext, keepupData, shareData, emojiData, inquiryData] = await Promise.all([
    activeGiftCatalogue(),
    query(
      `SELECT st.id, st.gift_id, st.gross_amount, st.platform_fee, st.net_amount, st.created_at,
              gc.name AS gift_name, gc.icon,
              u.id AS supporter_id, u.username AS supporter_username, u.full_name AS supporter_full_name,
              u.avatar_url AS supporter_avatar_url, u.role AS supporter_role, u.company_suffix AS supporter_company_suffix
       FROM live_support_transactions st
       JOIN live_gift_catalogue gc ON gc.id = st.gift_id
       JOIN users u ON u.id = st.supporter_id
       WHERE st.stream_id = $1 AND st.status = 'success'
       ORDER BY st.created_at DESC LIMIT 25`,
      [streamId],
    ),
    query(
      `SELECT u.id, u.username, u.full_name, u.avatar_url, u.role, u.company_suffix,
              SUM(st.gross_amount)::int AS amount
       FROM live_support_transactions st JOIN users u ON u.id = st.supporter_id
       WHERE st.stream_id = $1 AND st.status = 'success'
       GROUP BY u.id, u.username, u.full_name, u.avatar_url, u.role, u.company_suffix
       ORDER BY amount DESC, MIN(st.created_at) ASC LIMIT 10`,
      [streamId],
    ),
    query(
      `SELECT COALESCE(SUM(gross_amount),0)::int AS gross_support,
              COALESCE(SUM(platform_fee),0)::int AS platform_fee,
              COALESCE(SUM(net_amount),0)::int AS net_earnings,
              COUNT(*)::int AS total_gifts
       FROM live_support_transactions WHERE stream_id = $1 AND status = 'success'`,
      [streamId],
    ),
    query(
      `SELECT gc.id, gc.name, gc.icon, COUNT(*)::int AS count, SUM(st.gross_amount)::int AS gross_amount
       FROM live_support_transactions st JOIN live_gift_catalogue gc ON gc.id=st.gift_id
       WHERE st.stream_id=$1 AND st.status='success'
       GROUP BY gc.id,gc.name,gc.icon ORDER BY gross_amount DESC`,
      [streamId],
    ),
    query(
      `SELECT COALESCE(SUM(net_amount),0)::int AS today_net_earnings
       FROM live_support_transactions
       WHERE talent_id=$1 AND status='success' AND created_at >= date_trunc('day', NOW())`,
      [stream.talent_id],
    ),
    loadHostContext(stream, caps),
    caps.follows
      ? query(
          `SELECT
             (SELECT COUNT(*)::int FROM subscriber_follows WHERE followed_id = $1) AS keepup_count,
             EXISTS(SELECT 1 FROM subscriber_follows WHERE follower_id = $2 AND followed_id = $1) AS keeping_up`,
          [stream.talent_id, viewerId || null],
        )
      : Promise.resolve({ rows: [{ keepup_count: 0, keeping_up: false }] }),
    // Share count is strictly private to the host. Never query or expose to viewers.
    isOwner && caps.shares
      ? query(`SELECT COUNT(*)::int AS share_count FROM live_stream_shares WHERE stream_id = $1`, [streamId])
      : Promise.resolve(null),
    caps.emojis
      ? (isOwner
          ? Promise.all([
              query(
                `SELECT emoji, COUNT(*)::int AS count
                 FROM live_private_emojis
                 WHERE stream_id = $1 AND talent_id = $2
                 GROUP BY emoji
                 ORDER BY count DESC, MAX(created_at) DESC`,
                [streamId, stream.talent_id],
              ),
              query(
                `SELECT e.id, e.emoji, e.created_at,
                        u.id AS sender_id, u.username AS sender_username, u.full_name AS sender_full_name,
                        u.avatar_url AS sender_avatar_url, u.role AS sender_role, u.company_suffix AS sender_company_suffix
                 FROM live_private_emojis e
                 JOIN users u ON u.id = e.sender_id
                 WHERE e.stream_id = $1 AND e.talent_id = $2
                 ORDER BY e.created_at DESC
                 LIMIT 30`,
                [streamId, stream.talent_id],
              ),
            ])
          : query(
              `SELECT id, emoji, created_at
               FROM live_private_emojis
               WHERE stream_id = $1 AND sender_id = $2
               ORDER BY created_at DESC
               LIMIT 12`,
              [streamId, viewerId],
            ))
      : Promise.resolve(null),
    caps.inquiries
      ? (isOwner
          ? query(
              `SELECT i.id, i.stream_id, i.sender_id, i.talent_id, i.body, i.quick_question_id, i.session_context,
                      i.reply_body, i.replied_at, i.created_at,
                      u.username AS sender_username, u.full_name AS sender_full_name,
                      u.avatar_url AS sender_avatar_url, u.role AS sender_role, u.company_suffix AS sender_company_suffix
               FROM live_private_inquiries i
               JOIN users u ON u.id = i.sender_id
               WHERE i.stream_id = $1 AND i.talent_id = $2
               ORDER BY i.created_at DESC
               LIMIT 50`,
              [streamId, stream.talent_id],
            )
          : query(
              `SELECT i.id, i.stream_id, i.sender_id, i.talent_id, i.body, i.quick_question_id, i.session_context,
                      i.reply_body, i.replied_at, i.created_at
               FROM live_private_inquiries i
               WHERE i.stream_id = $1 AND i.sender_id = $2
               ORDER BY i.created_at DESC
               LIMIT 30`,
              [streamId, viewerId],
            ))
      : Promise.resolve({ rows: [] }),
  ])

  let privateEmojis
  if (isOwner) {
    const counts = Array.isArray(emojiData) ? emojiData[0]?.rows || [] : []
    const recent = Array.isArray(emojiData) ? emojiData[1]?.rows || [] : []
    const total = counts.reduce((sum, item) => sum + Number(item.count || 0), 0)
    privateEmojis = { total, counts, recent }
  } else {
    privateEmojis = { recent_by_me: emojiData?.rows || [] }
  }

  let blockInfo = { blocked: false, blocked_by_me: false }
  if (viewerId && !isOwner && caps.associates) {
    const { rows: blockedCol } = await query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'associate_links' AND column_name = 'blocked_by'
       ) AS ok`,
    )
    const withBlockedBy = Boolean(blockedCol[0]?.ok)
    const { rows: linkRows } = await query(
      `SELECT status, requester_id${withBlockedBy ? ', blocked_by' : ''}
       FROM associate_links
       WHERE member_low = LEAST($1::uuid, $2::uuid)
         AND member_high = GREATEST($1::uuid, $2::uuid)
       LIMIT 1`,
      [viewerId, stream.talent_id],
    )
    if (linkRows[0]?.status === 'blocked') {
      const blocker = withBlockedBy ? (linkRows[0].blocked_by || linkRows[0].requester_id) : linkRows[0].requester_id
      blockInfo = { blocked: true, blocked_by_me: Boolean(blocker && blocker === viewerId) }
    }
  }

  let blockedByHostIds = []
  if (viewerId && isOwner && caps.associates) {
    const { rows: blockedCol } = await query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'associate_links' AND column_name = 'blocked_by'
       ) AS ok`,
    )
    const blockerExpr = blockedCol[0]?.ok ? 'COALESCE(blocked_by, requester_id)' : 'requester_id'
    const { rows: blockedRows } = await query(
      `SELECT CASE WHEN member_low = $1 THEN member_high ELSE member_low END AS peer_id
       FROM associate_links
       WHERE status = 'blocked'
         AND (member_low = $1 OR member_high = $1)
         AND ${blockerExpr} = $1`,
      [stream.talent_id],
    )
    blockedByHostIds = blockedRows.map((r) => r.peer_id)
  }

  const [bentoClips, chatData] = await Promise.all([
    listBentoClips({ streamId }),
    listLiveChatMessages(streamId, viewerId, { limit: 50 }).catch(() => ({ messages: [] })),
  ])

  const response = {
    ...stream,
    gifts,
    recent_support: support.rows,
    top_supporters: top.rows,
    earnings: { ...earnings.rows[0], today_net_earnings: today.rows[0]?.today_net_earnings || 0 },
    gift_breakdown: breakdown.rows,
    platform_fee_bps: feeBps(),
    host_hats: hostContext.hostHats,
    session_context: hostContext.session_context,
    quick_questions: hostContext.quick_questions,
    keeping_up: isOwner ? false : Boolean(keepupData.rows[0]?.keeping_up),
    keepup_count: Number(keepupData.rows[0]?.keepup_count || 0),
    private_emojis: privateEmojis,
    private_inquiries: inquiryData?.rows || [],
    chat_messages: chatData?.messages || [],
    block_status: blockInfo,
    replay: {
      available: Boolean(stream.replay_available),
      url: stream.replay_url || null,
      expires_at: stream.replay_expires_at || null,
      purged_at: stream.replay_purged_at || null,
      external_export_url: stream.external_export_url || null,
      external_export_provider: stream.external_export_provider || null,
      external_exported_at: stream.external_exported_at || null,
    },
    bento_clips: bentoClips,
  }

  if (isOwner) {
    response.share_count = Number(shareData?.rows?.[0]?.share_count || 0)
    response.blocked_user_ids = blockedByHostIds
  }

  return response
}

// One Cloudinary poll per active room / 15 seconds, shared through Postgres
// across every Vercel instance. Only the provider, not a subscriber, can
// turn a Cloudinary room LIVE. A stopped stream is no longer publicly active.
export async function refreshCloudinaryLive(streamId){
  // Older databases may still run the MediaMTX-only schema.
  const {rows:installed}=await query(`SELECT EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_name='live_streams' AND column_name='cloudinary_stream_id') AS enabled`)
  if(!installed[0]?.enabled)return
  const {rows}=await query(`UPDATE live_streams
    SET cloudinary_checked_at=NOW()
    WHERE id=$1 AND cloudinary_stream_id IS NOT NULL
      AND status IN ('starting','live','reconnecting')
      AND (cloudinary_checked_at IS NULL OR cloudinary_checked_at < NOW()-INTERVAL '15 seconds')
    RETURNING cloudinary_stream_id,status`,[streamId])
  const stream=rows[0]
  if(!stream)return
  try{
    const actual=await getCloudinaryLive(stream.cloudinary_stream_id)
    const state=String(actual.status||'').toLowerCase()
    const active=['active','live','running'].includes(state)
    // Only allow active -> live and previously live -> ended, never mark
    // an idle session live based on successful room creation.
    const next=active?'live':stream.status==='live'?'ended':'starting'
    const media=active?'connected':next==='ended'?'ended':'authorizing'
    const updated=await query(`UPDATE live_streams SET status=$2,media_status=$3,
      started_at=CASE WHEN $2='live' THEN COALESCE(started_at,NOW()) ELSE started_at END,
      ended_at=CASE WHEN $2='ended' THEN COALESCE(ended_at,NOW()) ELSE ended_at END,
      updated_at=NOW()
      WHERE id=$1 AND cloudinary_stream_id=$4 AND status IN ('starting','live','reconnecting')
      RETURNING id`,[streamId,next,media,stream.cloudinary_stream_id])
    if(updated.rows.length)emitLiveEvent(streamId,'stream_status',{status:next,media_status:media})
  }catch(error){
    // Retain the last known state on transient provider failures.
    console.error('Cloudinary Live status refresh failed:',error.message)
  }
}

// Check LiveKit's actual host participant, not an untrusted browser status.
// The check is rate-limited in PostgreSQL across Vercel instances.
export async function refreshLivekitStream(streamId){
  const {rows}=await query(`UPDATE live_streams SET last_media_event_at=NOW()
    WHERE id=$1 AND stream_path LIKE 'lk-%'
      AND status IN ('starting','live','reconnecting')
      AND (last_media_event_at IS NULL OR last_media_event_at < NOW()-INTERVAL '15 seconds')
    RETURNING stream_path,status,talent_id,started_at,created_at,updated_at`,[streamId])
  const stream=rows[0]
  if(!stream)return
  try{
    const publishing=await livekitHostPublishing(stream.stream_path,stream.talent_id)
    const now=Date.now()
    const startingExpired=!stream.started_at&&now-new Date(stream.created_at).getTime()>120000
    const reconnectExpired=stream.status==='reconnecting'&&now-new Date(stream.updated_at).getTime()>120000
    const next=publishing?'live'
      :startingExpired?'failed'
      :reconnectExpired?'ended'
      :stream.started_at?'reconnecting':'starting'
    const media=publishing?'connected':next==='starting'?'authorizing':
      next==='reconnecting'?'disconnected':next
    if(next==='ended')await deleteLivekitRoom(stream.stream_path)
    const updated=await query(`UPDATE live_streams SET status=$2,media_status=$3,
      started_at=CASE WHEN $2='live' THEN COALESCE(started_at,NOW()) ELSE started_at END,
      ended_at=CASE WHEN $2='ended' THEN COALESCE(ended_at,NOW()) ELSE ended_at END,
      updated_at=CASE WHEN status IS DISTINCT FROM $2 THEN NOW() ELSE updated_at END
      WHERE id=$1 AND stream_path=$4 AND status IN ('starting','live','reconnecting')
      RETURNING id`,[streamId,next,media,stream.stream_path])
    if(updated.rows.length&&next!==stream.status)
      emitLiveEvent(streamId,'stream_status',{status:next,media_status:media})
  }catch(error){
    // Do not incorrectly end a broadcaster because of a transient API failure.
    console.error('LiveKit status check failed:',error.message)
  }
}

// No arbitrary room names, identities or publisher rights can come from the
// client: the authenticated session and database ownership decide the grant.
export async function getLivekitParticipantCredentials(userId,streamId){
  streamId=requireUuid(streamId,'stream_id')
  const {rows}=await query('SELECT talent_id,stream_path,status FROM live_streams WHERE id=$1',[streamId])
  const room=rows[0]
  if(!room||!isLivekitStream(room))throw liveError(404,'LiveKit broadcast not found.')
  if(['ended','failed'].includes(room.status))throw liveError(409,'This broadcast has ended.')
  const publisher=room.talent_id===userId
  if(!publisher&&!['live','reconnecting'].includes(room.status))
    throw liveError(409,'This Talent has not started broadcasting yet.')
  return livekitJoinCredentials({room:room.stream_path,userId,publisher})
}

export async function getCloudinaryPublisherDetails(userId,streamId){
  requireUuid(streamId,'stream_id')
  const {rows}=await query('SELECT talent_id,cloudinary_stream_id,status FROM live_streams WHERE id=$1',[streamId])
  const room=rows[0]
  if(!room||room.talent_id!==userId)throw liveError(404,'Broadcast not found.')
  if(!room.cloudinary_stream_id)throw liveError(400,'This broadcast uses browser publishing, not RTMP.')
  if(['ended','failed'].includes(room.status))throw liveError(409,'This broadcast has ended.')
  const live=await getCloudinaryLive(room.cloudinary_stream_id)
  return {rtmp_url:live.rtmpUrl,stream_key:live.streamKey,
    hls_url:live.hlsUrl,status:live.status}
}

export async function createStream(userId, body) {
  const title = cleanText(body.title, 120, 'Live title')
  const category = cleanText(body.category, 80, 'Talent category')

  const { rows: userRows } = await query(`SELECT id, role FROM users WHERE id = $1`, [userId])
  const user = userRows[0]
  if (!user) throw liveError(401, 'Unauthorized')
  if (!['talent', 'dual'].includes(user.role)) throw liveError(403, 'Only Talent accounts can go live.')

  await assertLiveBroadcastAllowed(userId)

  const availability=await resolveBroadcastAvailability()
  if(!availability.ready){
    throw liveError(503,availability.message||
      'No working Live transport is available. Enable Cloudinary Live Streaming or configure a reachable WebRTC media relay.')
  }
  const streamId=crypto.randomUUID()
  const streamPath=streamPathForId(streamId)

  if(availability.mode==='platform'){
    const stream=await createPlatformStream(userId,{streamId,title,category})
    return {stream:publicStream(stream),media_mode:'platform'}
  }

  if(availability.mode==='livekit'){
    const roomName=livekitRoomName(streamId)
    const {rows:existing}=await query(`SELECT COUNT(*)::int AS total FROM live_streams
      WHERE talent_id=$1 AND status IN ('starting','live','reconnecting') AND stream_path LIKE 'lk-%'`,[userId])
    if(Number(existing[0]?.total)>0)throw liveError(409,'End your existing LiveKit broadcast before starting another.')
    await createLivekitRoom(roomName)
    try{
      const {rows}=await query(`INSERT INTO live_streams
        (id,talent_id,title,category,status,stream_path,media_status,last_media_event_at)
        VALUES($1,$2,$3,$4,'starting',$5,'authorizing',NOW()) RETURNING *`,
        [streamId,userId,title,category,roomName])
      return {stream:publicStream(rows[0]),media_mode:'livekit',
        ...livekitJoinCredentials({room:roomName,userId,publisher:true})}
    }catch(error){await deleteLivekitRoom(roomName).catch(()=>{});throw error}
  }

  if(availability.mode==='cloudinary'){
    const {rows:installed}=await query(`SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_name='live_streams' AND column_name='cloudinary_stream_id'
    ) AS installed`)
    if(!installed[0]?.installed)
      throw liveError(503,'Apply the Cloudinary Live RTMP broadcasting migration in Admin before starting Live.')
    const {rows:limits}=await query(`SELECT
      COUNT(*) FILTER(WHERE status IN ('starting','live','reconnecting'))::int AS active,
      COUNT(*) FILTER(WHERE created_at>NOW()-INTERVAL '1 day')::int AS today
      FROM live_streams WHERE talent_id=$1 AND cloudinary_stream_id IS NOT NULL`,[userId])
    if(Number(limits[0]?.active)>0)
      throw liveError(409,'End your existing Cloudinary Live before creating another.')
    if(Number(limits[0]?.today)>=6)
      throw liveError(429,'Daily Cloudinary Live room limit reached. Try again tomorrow.')
    const upstream=await createCloudinaryLive(title)
    try{
      const {rows}=await query(`INSERT INTO live_streams
        (id,talent_id,title,category,status,stream_path,cloudinary_stream_id,
          cloudinary_hls_url,media_status,last_media_event_at,cloudinary_checked_at)
        VALUES($1,$2,$3,$4,'starting',$5,$6,$7,'authorizing',NOW(),NOW())
        RETURNING *`,
        [streamId,userId,title,category,streamPath,upstream.id,upstream.hlsUrl])
      return {stream:publicStream(rows[0]),media_mode:'cloudinary',
        rtmp_url:upstream.rtmpUrl,stream_key:upstream.streamKey}
    }catch(error){
      await deleteCloudinaryLive(upstream.id).catch(err=>console.error('Cloudinary Live cleanup failed:',err.message))
      throw error
    }
  }

  const publishToken=crypto.randomBytes(32).toString('base64url')
  const tokenHash=hashPublishToken(publishToken).toString('hex')
  const endpoints=buildLiveMediaEndpoints(streamPath)
  const {rows}=await query(`INSERT INTO live_streams
    (id,talent_id,title,category,status,stream_path,publish_token_hash,media_status,last_media_event_at)
    VALUES($1,$2,$3,$4,'starting',$5,$6,'authorizing',NOW()) RETURNING *`,
    [streamId,userId,title,category,streamPath,tokenHash])
  return {stream:publicStream(rows[0]),media_mode:'mediamtx',
    ingest_url:endpoints.ingestUrl,publish_token:publishToken}
}

async function ownerStreamForUpdate(client, userId, streamId) {
  const { rows } = await client.query(`SELECT * FROM live_streams WHERE id=$1 FOR UPDATE`, [streamId])
  const stream = rows[0]
  if (!stream) throw liveError(404, 'Live stream not found.')
  if (stream.talent_id !== userId) throw liveError(403, 'Only the Talent who created this Live can manage it.')
  return stream
}

export async function markStreamLive(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  await assertLiveBroadcastAllowed(userId)
  const client = await getClient()
  let stream
  try {
    await client.query('BEGIN')
    stream = await ownerStreamForUpdate(client, userId, streamId)
    if (stream.status === 'ended') throw liveError(409, 'This Live has already ended.')
    if (stream.status === 'failed') throw liveError(409, 'This Live publish session has failed.')
    if(isPlatformStream(stream))throw liveError(409,'Live starts after the first camera video segment is received.')
    if(stream.cloudinary_stream_id)throw liveError(409,'Cloudinary broadcasts become live only after the RTMP source connects.')
    if(isLivekitStream(stream)&&!await livekitHostPublishing(stream.stream_path,userId))
      throw liveError(409,'Camera and microphone are not publishing to LiveKit yet.')
    const { rows } = await client.query(
      `UPDATE live_streams
       SET status='live', media_status='connected', started_at=COALESCE(started_at,NOW()),
           last_media_event_at=NOW(), updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [streamId],
    )
    stream = rows[0]
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  emitLiveEvent(streamId, 'stream_status', { status: 'live', media_status: 'connected' })
  return { stream: publicStream(stream) }
}

export async function publisherState(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const state = cleanText(body.state, 30, 'Publisher state').toLowerCase()
  const allowed = new Set(['new', 'connecting', 'connected', 'disconnected', 'failed'])
  if (!allowed.has(state)) throw liveError(400, 'Unsupported publisher state.')

  const client = await getClient()
  let stream
  try {
    await client.query('BEGIN')
    stream = await ownerStreamForUpdate(client, userId, streamId)
    if(isPlatformStream(stream))throw liveError(409,'Live status is verified from incoming video.')
    if(stream.cloudinary_stream_id)throw liveError(409,'Cloudinary broadcast state is verified directly with the provider.')
    if(isLivekitStream(stream))throw liveError(409,'LiveKit broadcast status is verified by the server, not the browser.')
    if (stream.status === 'ended') {
      await client.query('COMMIT')
      return { stream: publicStream(stream) }
    }

    let status = stream.status
    if (state === 'connected') status = 'live'
    else if (state === 'disconnected') status = stream.started_at ? 'reconnecting' : 'starting'
    else if (state === 'failed') status = 'failed'
    else if (!stream.started_at) status = 'starting'

    const { rows } = await client.query(
      `UPDATE live_streams
       SET status=$2, media_status=$3,
           started_at=CASE WHEN $2='live' THEN COALESCE(started_at,NOW()) ELSE started_at END,
           publish_token_hash=CASE WHEN $2='failed' THEN NULL ELSE publish_token_hash END,
           last_media_event_at=NOW(), updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [streamId, status, state],
    )
    stream = rows[0]
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  emitLiveEvent(streamId, 'stream_status', { status: stream.status, media_status: state })
  return { stream: publicStream(stream) }
}

export async function authorizeMediaPublish(body) {
  const action=String(body?.action||'').trim().toLowerCase()
  const protocol=String(body?.protocol||'').trim().toLowerCase()
  const path=String(body?.path||'').trim()
  const token=String(body?.token||'')
  // MediaMTX invokes this endpoint for both publishing and playback.
  // Previously only publishing was allowed, so all viewer HLS requests
  // could fail authorization even when a publisher was connected.
  if(!/^live-[a-f0-9-]{36}$/.test(path))return false
  const {rows}=await query(
    `SELECT id,status,publish_token_hash FROM live_streams WHERE stream_path=$1 LIMIT 1`,
    [path],
  )
  const stream=rows[0]
  if(!stream)return false
  if((action==='read'||action==='playback')&&['hls','webrtc'].includes(protocol))
    return stream.status==='live'||stream.status==='reconnecting'
  if(action!=='publish'||protocol!=='webrtc'||!token)return false
  if(!PUBLISH_STATES.has(stream.status)||!safeTokenMatch(token,stream.publish_token_hash))return false
  await query(
    `UPDATE live_streams SET media_status='connecting',last_media_event_at=NOW(),updated_at=NOW()
      WHERE id=$1`,
    [stream.id],
  )
  return true
}

export async function heartbeatViewer(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const { rows } = await query(`SELECT status FROM live_streams WHERE id=$1`, [streamId])
  if (!rows[0]) throw liveError(404, 'Live stream not found.')
  if (rows[0].status === 'ended') return { viewer_count: 0 }
  await query(
    `INSERT INTO live_viewers (stream_id,user_id,last_seen_at) VALUES ($1,$2,NOW())
     ON CONFLICT (stream_id,user_id) DO UPDATE SET last_seen_at=EXCLUDED.last_seen_at`,
    [streamId, userId],
  )
  const count = await viewerCount(streamId)
  emitLiveEvent(streamId, 'viewer_count', { viewer_count: count })
  return { viewer_count: count }
}

export async function likeStream(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const client = await getClient()
  let likedByMe = false
  let likes = 0
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(`SELECT status FROM live_streams WHERE id=$1 FOR SHARE`, [streamId])
    if (!rows[0]) throw liveError(404, 'Live stream not found.')
    if (!['live', 'reconnecting'].includes(rows[0].status)) throw liveError(409, 'This Live is not active.')
    const deleted = await client.query(
      `DELETE FROM live_stream_likes WHERE stream_id=$1 AND user_id=$2`,
      [streamId, userId],
    )
    if (deleted.rowCount > 0) {
      likedByMe = false
    } else {
      await client.query(
        `INSERT INTO live_stream_likes (stream_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [streamId, userId],
      )
      likedByMe = true
    }
    const { rows: totals } = await client.query(
      `SELECT COUNT(*)::int AS likes FROM live_stream_likes WHERE stream_id=$1`,
      [streamId],
    )
    likes = totals[0]?.likes || 0
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  emitLiveEvent(streamId, 'likes', { likes })
  return { likes, liked_by_me: likedByMe }
}

export async function recordShare(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const method = String(body.method || 'link').trim().toLowerCase()
  if (!SHARE_METHODS.has(method)) throw liveError(400, 'Unsupported share method.')

  const { rows: installed } = await query(`SELECT to_regclass('live_stream_shares') IS NOT NULL AS ok`)
  if (!installed[0]?.ok) throw liveError(503, 'Apply the Live interactions migration in Admin first.')

  const { rows } = await query(`SELECT id, talent_id, status FROM live_streams WHERE id=$1`, [streamId])
  const stream = rows[0]
  if (!stream) throw liveError(404, 'Live stream not found.')
  if (['ended', 'failed'].includes(stream.status)) throw liveError(409, 'This Live has already ended.')

  await query(
    `INSERT INTO live_stream_shares (stream_id, user_id, method)
     VALUES ($1, $2, $3)
     ON CONFLICT (stream_id, user_id, shared_on) DO NOTHING`,
    [streamId, userId, method],
  )

  if (stream.talent_id === userId) {
    const { rows: totals } = await query(
      `SELECT COUNT(*)::int AS share_count FROM live_stream_shares WHERE stream_id=$1`,
      [streamId],
    )
    return { shared: true, share_count: Number(totals[0]?.share_count || 0) }
  }
  return { shared: true }
}

export async function sendPrivateEmoji(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const emoji = String(body.emoji || '').trim()
  if (!PRIVATE_EMOJI_SET.has(emoji)) throw liveError(400, 'Choose one of the curated Live reaction emojis.')

  const { rows: installed } = await query(`SELECT to_regclass('live_private_emojis') IS NOT NULL AS ok`)
  if (!installed[0]?.ok) throw liveError(503, 'Apply the Live interactions migration in Admin first.')

  const { rows } = await query(`SELECT id, talent_id, status FROM live_streams WHERE id=$1`, [streamId])
  const stream = rows[0]
  if (!stream) throw liveError(404, 'Live stream not found.')
  if (!['live', 'reconnecting'].includes(stream.status)) {
    throw liveError(409, 'Private emojis can only be sent while the Talent is live.')
  }
  if (stream.talent_id === userId) throw liveError(400, 'You cannot send private emojis to your own Live.')

  await checkNotBlocked(userId, stream.talent_id)

  const { rows: rate } = await query(
    `SELECT COUNT(*)::int AS n FROM live_private_emojis
     WHERE stream_id=$1 AND sender_id=$2 AND created_at > NOW() - INTERVAL '10 minutes'`,
    [streamId, userId],
  )
  if (Number(rate[0]?.n || 0) >= 40) throw liveError(429, 'Slow down on emoji reactions for a moment.')

  const { rows: inserted } = await query(
    `INSERT INTO live_private_emojis (stream_id, sender_id, talent_id, emoji)
     VALUES ($1, $2, $3, $4)
     RETURNING id, emoji, created_at`,
    [streamId, userId, stream.talent_id, emoji],
  )
  return { ok: true, reaction: inserted[0] }
}

export async function sendPrivateInquiry(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const text = cleanText(body.body, 500, 'Private inquiry message')
  const quickQuestionId = body.quick_question_id ? String(body.quick_question_id).trim().slice(0, 64) : null

  const caps = await getInteractionCapabilities()
  if (!caps.inquiries) throw liveError(503, 'Apply the Live interactions migration in Admin first.')

  const { rows } = await query(`SELECT id, talent_id, title, category, status FROM live_streams WHERE id=$1`, [streamId])
  const stream = rows[0]
  if (!stream) throw liveError(404, 'Live stream not found.')
  if (!['starting', 'live', 'reconnecting'].includes(stream.status)) {
    throw liveError(409, 'Private inquiries are closed because this Live has ended.')
  }
  if (stream.talent_id === userId) throw liveError(400, 'You cannot send an inquiry to your own Live.')

  await assertInquireAllowed(userId)
  await checkNotBlocked(userId, stream.talent_id)

  const { rows: rate } = await query(
    `SELECT COUNT(*)::int AS n FROM live_private_inquiries
     WHERE sender_id=$1 AND created_at > NOW() - INTERVAL '1 hour'`,
    [userId],
  )
  if (Number(rate[0]?.n || 0) >= 20) throw liveError(429, 'Too many private inquiries in the past hour. Try again shortly.')

  const hostContext = await loadHostContext(stream, caps)
  if (quickQuestionId && !hostContext.quick_questions.some((q) => q.id === quickQuestionId)) {
    throw liveError(400, 'That quick question does not match this Live session.')
  }

  const { rows: inserted } = await query(
    `INSERT INTO live_private_inquiries (stream_id, sender_id, talent_id, body, quick_question_id, session_context)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     RETURNING id, stream_id, sender_id, talent_id, body, quick_question_id, session_context, reply_body, replied_at, created_at`,
    [streamId, userId, stream.talent_id, text, quickQuestionId, JSON.stringify(hostContext.session_context)],
  )
  const inquiry = inserted[0]

  const { rows: senderRows } = await query(`SELECT username, full_name FROM users WHERE id=$1`, [userId])
  const senderLabel = senderRows[0]?.full_name || (senderRows[0]?.username ? `@${senderRows[0].username}` : 'A viewer')

  await notifyUser({
    userId: stream.talent_id,
    type: 'live_inquiry',
    title: `Private Live inquiry from ${senderLabel}`,
    body: text.slice(0, 140),
    linkUrl: `/live/stage/${streamId}`,
    metadata: { stream_id: streamId, inquiry_id: inquiry.id, quick_question_id: quickQuestionId },
  })

  return { inquiry }
}

export async function replyPrivateInquiry(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const inquiryId = requireUuid(body.inquiry_id, 'inquiry_id')
  const replyBody = cleanText(body.reply_body, 500, 'Private reply')

  const { rows: installed } = await query(`SELECT to_regclass('live_private_inquiries') IS NOT NULL AS ok`)
  if (!installed[0]?.ok) throw liveError(503, 'Apply the Live interactions migration in Admin first.')

  const { rows: streamRows } = await query(`SELECT id, talent_id, title FROM live_streams WHERE id=$1`, [streamId])
  const stream = streamRows[0]
  if (!stream) throw liveError(404, 'Live stream not found.')
  if (stream.talent_id !== userId) throw liveError(403, 'Only the Live host can reply to private inquiries.')

  const { rows: updated } = await query(
    `UPDATE live_private_inquiries
     SET reply_body = $4, replied_at = NOW()
     WHERE id = $1 AND stream_id = $2 AND talent_id = $3
     RETURNING id, stream_id, sender_id, talent_id, body, quick_question_id, session_context, reply_body, replied_at, created_at`,
    [inquiryId, streamId, userId, replyBody],
  )
  const inquiry = updated[0]
  if (!inquiry) throw liveError(404, 'Private inquiry not found.')

  await notifyUser({
    userId: inquiry.sender_id,
    type: 'live_inquiry_reply',
    title: `Host replied to your Live inquiry`,
    body: replyBody.slice(0, 140),
    linkUrl: `/live/stage/${streamId}`,
    metadata: { stream_id: streamId, inquiry_id: inquiry.id },
  })

  return { inquiry }
}

export async function toggleKeepUp(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const { rows: streamRows } = await query(`SELECT id, talent_id FROM live_streams WHERE id=$1`, [streamId])
  const stream = streamRows[0]
  if (!stream) throw liveError(404, 'Live stream not found.')
  if (stream.talent_id === userId) throw liveError(400, 'You cannot KeepUp with yourself.')

  const { rows: meta } = await query(
    `SELECT to_regclass('subscriber_follows') IS NOT NULL AS follows, to_regclass('associate_links') IS NOT NULL AS links`,
  )
  if (!meta[0]?.follows || !meta[0]?.links) {
    throw liveError(503, 'Apply the Associates & Inbox migration in Admin first.')
  }

  const { rows: existing } = await query(
    `SELECT 1 FROM subscriber_follows WHERE follower_id = $1 AND followed_id = $2 LIMIT 1`,
    [userId, stream.talent_id],
  )
  const wasFollowing = existing.length > 0
  await associatesAction(userId, {
    action: wasFollowing ? 'associate_unfollow' : 'associate_follow',
    other_id: stream.talent_id,
  })
  const { rows: countRows } = await query(
    `SELECT COUNT(*)::int AS count FROM subscriber_follows WHERE followed_id = $1`,
    [stream.talent_id],
  )
  return {
    keeping_up: !wasFollowing,
    keepup_count: Number(countRows[0]?.count || 0),
  }
}

export async function blockLiveParticipant(userId, body = {}) {
  const targetId = requireUuid(body.target_user_id || body.other_id, 'target_user_id')
  return associatesAction(userId, { action: 'associate_block', other_id: targetId })
}

export async function unblockLiveParticipant(userId, body = {}) {
  const targetId = requireUuid(body.target_user_id || body.other_id, 'target_user_id')
  return associatesAction(userId, { action: 'associate_unblock', other_id: targetId })
}

export async function sendSupport(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const giftId = cleanText(body.gift_id, 64, 'Gift')
  const idempotencyKey = cleanText(body.idempotency_key, 100, 'Idempotency key')
  const client = await getClient()
  let result
  try {
    await client.query('BEGIN')
    const { rows: streamRows } = await client.query(`SELECT * FROM live_streams WHERE id=$1 FOR UPDATE`, [streamId])
    const stream = streamRows[0]
    if (!stream) throw liveError(404, 'Live stream not found.')
    if (!['live', 'reconnecting'].includes(stream.status)) throw liveError(409, 'Support can only be sent while the Talent is live.')
    if (stream.talent_id === userId) throw liveError(400, 'You cannot support your own Live.')
    await checkNotBlocked(userId, stream.talent_id, client)

    const { rows: dupeRows } = await client.query(
      `SELECT * FROM live_support_transactions WHERE supporter_id=$1 AND idempotency_key=$2`,
      [userId, idempotencyKey],
    )
    if (dupeRows[0]) {
      await client.query('COMMIT')
      return { transaction: dupeRows[0], already_processed: true }
    }

    const { rows: giftRows } = await client.query(
      `SELECT * FROM live_gift_catalogue WHERE id=$1 AND active=true FOR SHARE`,
      [giftId],
    )
    const gift = giftRows[0]
    if (!gift) throw liveError(400, 'That Talent Support gift is unavailable.')

    let gross = Number(gift.amount)
    if (gift.custom_amount) {
      gross = Number(body.custom_amount)
      if (!Number.isInteger(gross) || gross < 100 || gross > 10000000) {
        throw liveError(400, 'Custom Talent Sponsor amount must be between ₦100 and ₦10,000,000.')
      }
    }
    if (!Number.isInteger(gross) || gross <= 0) throw liveError(500, 'Gift configuration is invalid.')

    const amounts = calculateFee(gross)
    await debitWallet(client, {
      userId,
      amount: amounts.gross,
      type: 'live_support_sent',
      reference: `live:${streamId}:${idempotencyKey}`,
      roomId: null,
    })
    await creditWallet(client, {
      userId: stream.talent_id,
      amount: amounts.net,
      type: 'live_support_earning',
      reference: `live-earning:${streamId}:${idempotencyKey}`,
      roomId: null,
    })

    const { rows } = await client.query(
      `INSERT INTO live_support_transactions
       (stream_id,supporter_id,talent_id,gift_id,gross_amount,platform_fee,net_amount,idempotency_key,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'success') RETURNING *`,
      [streamId, userId, stream.talent_id, gift.id, amounts.gross, amounts.platformFee, amounts.net, idempotencyKey],
    )
    result = { transaction: rows[0], gift }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err.code === '23505') {
      const { rows } = await query(
        `SELECT * FROM live_support_transactions WHERE supporter_id=$1 AND idempotency_key=$2`,
        [userId, idempotencyKey],
      )
      if (rows[0]) return { transaction: rows[0], already_processed: true }
    }
    throw err
  } finally {
    client.release()
  }

  const { rows: supporterRows } = await query(
    `SELECT id,username,full_name,avatar_url,role,company_suffix FROM users WHERE id=$1`,
    [userId],
  )
  const supporter = supporterRows[0]

  emitLiveEvent(streamId, 'support', {
    transaction: {
      id: result.transaction.id,
      gift_id: result.transaction.gift_id,
      gross_amount: result.transaction.gross_amount,
      platform_fee: result.transaction.platform_fee,
      net_amount: result.transaction.net_amount,
      created_at: result.transaction.created_at,
    },
    gift: { id: result.gift.id, name: result.gift.name, icon: result.gift.icon },
    supporter,
  })

  await notifyUser({
    userId: result.transaction.talent_id,
    type: 'live_support_received',
    title: `You received ${result.gift.name}`,
    body: `${supporter?.full_name || `^${supporter?.username || 'supporter'}`} supported you with ₦${result.transaction.gross_amount.toLocaleString()}.`,
    linkUrl: `/live/stage/${streamId}`,
    metadata: { stream_id: streamId, gift_id: result.gift.id, amount: result.transaction.gross_amount },
  })

  return { ...result, already_processed: false }
}

export async function endStream(userId, body) {
  const streamId = requireUuid(body.stream_id, 'stream_id')
  // Stop the actual Cloudinary source BEFORE hiding the room. A database
  // status update alone would leave the video publicly accessible.
  const {rows:upstream}=await query('SELECT * FROM live_streams WHERE id=$1',[streamId])
  if(!upstream[0]||upstream[0].talent_id!==userId)throw liveError(404,'Live broadcast not found.')
  if(isLivekitStream(upstream[0])&&upstream[0].status!=='ended')
    await deleteLivekitRoom(upstream[0].stream_path)
  if(upstream[0].cloudinary_stream_id&&upstream[0].status!=='ended'){
    if(upstream[0].status==='starting')
      await deleteCloudinaryLive(upstream[0].cloudinary_stream_id)
    else await idleCloudinaryLive(upstream[0].cloudinary_stream_id)
  }
  const client = await getClient()
  let stream
  try {
    await client.query('BEGIN')
    stream = await ownerStreamForUpdate(client, userId, streamId)
    if (stream.status === 'ended') {
      await client.query('COMMIT')
      return { stream: publicStream(stream) }
    }
    const retentionSchema = await retentionSchemaStatus(client)
    const { rows } = await client.query(
      retentionSchema.replay_columns
        ? `UPDATE live_streams
           SET status='ended', media_status='ended', publish_token_hash=NULL,
               ended_at=NOW(),
               replay_expires_at=COALESCE(replay_expires_at, NOW() + INTERVAL '7 days'),
               replay_url=COALESCE(replay_url, cloudinary_hls_url),
               last_media_event_at=NOW(), updated_at=NOW()
           WHERE id=$1 RETURNING *`
        : `UPDATE live_streams
           SET status='ended', media_status='ended', publish_token_hash=NULL,
               ended_at=NOW(), last_media_event_at=NOW(), updated_at=NOW()
           WHERE id=$1 RETURNING *`,
      [streamId],
    )
    stream = rows[0]
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  emitLiveEvent(streamId, 'stream_status', { status: 'ended', media_status: 'ended' })
  if(isPlatformStream(stream))await clearPlatformSegments(streamId)

  const { rows } = await query(
    `SELECT COALESCE(SUM(gross_amount),0)::int AS gross, COUNT(*)::int AS gifts
     FROM live_support_transactions WHERE stream_id=$1 AND status='success'`,
    [streamId],
  )
  await notifyUser({
    userId,
    type: 'live_ended',
    title: 'Your Live ended',
    body: `You received ₦${Number(rows[0]?.gross || 0).toLocaleString()} in support across ${rows[0]?.gifts || 0} gifts.`,
    linkUrl: `/live/stage/${streamId}`,
    metadata: { stream_id: streamId, gross_support: rows[0]?.gross || 0 },
  })
  return { stream: publicStream(stream) }
}

export function makeIdempotencyKey() {
  return crypto.randomUUID()
}

// Legacy admin compatibility: Arena disputes are no longer part of ChombuTar Live.
export async function resolveDispute() {
  throw liveError(410, 'Arena Live disputes are deprecated.')
}
