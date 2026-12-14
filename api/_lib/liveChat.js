// Path: api/_lib/liveChat.js
// Server-authoritative real-time chat for active Live broadcast streams.

import { query } from './db.js'
import { emitLiveEvent } from './liveRealtime.js'
import { assertInquireAllowed } from './liveModeration.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ACTIVE_STREAM_STATES = new Set(['starting', 'live', 'reconnecting'])
const MAX_CHAT_LENGTH = 300
const RATE_LIMIT_WINDOW_SECONDS = 30
const RATE_LIMIT_MAX_MESSAGES = 15

let schemaReadyPromise = null

function chatError(status, message) {
  return Object.assign(new Error(message), { status })
}

function requireUuid(value, label = 'id') {
  const clean = String(value || '').trim()
  if (!UUID_RE.test(clean)) throw chatError(400, `A valid ${label} is required.`)
  return clean
}

function cleanChatBody(value) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim()
  if (!clean) throw chatError(400, 'Chat message cannot be empty.')
  if (clean.length > MAX_CHAT_LENGTH) {
    throw chatError(400, `Chat message must be ${MAX_CHAT_LENGTH} characters or less.`)
  }
  return clean
}

function cleanClientId(value) {
  if (value == null) return null
  const clean = String(value).trim().slice(0, 80)
  return clean || null
}

export async function ensureLiveChatSchema() {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS live_chat_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          stream_id UUID NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
          sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 300),
          client_id TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`
        CREATE INDEX IF NOT EXISTS idx_live_chat_messages_stream_created
        ON live_chat_messages(stream_id, created_at DESC, id DESC)
      `)
      await query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_live_chat_messages_client_dedup
        ON live_chat_messages(stream_id, sender_id, client_id)
        WHERE client_id IS NOT NULL
      `)
    })().catch((err) => {
      schemaReadyPromise = null
      throw err
    })
  }
  return schemaReadyPromise
}

async function checkNotBlocked(userA, userB) {
  if (!userA || !userB || userA === userB) return
  const { rows: meta } = await query(`SELECT to_regclass('associate_links') IS NOT NULL AS has_links`)
  if (!meta[0]?.has_links) return
  const { rows } = await query(
    `SELECT 1 FROM associate_links
     WHERE member_low = LEAST($1::uuid, $2::uuid)
       AND member_high = GREATEST($1::uuid, $2::uuid)
       AND status = 'blocked'
     LIMIT 1`,
    [userA, userB],
  )
  if (rows.length) throw chatError(403, 'You cannot send chat messages to this Live broadcast.')
}

function mapChatRow(row, talentId) {
  return {
    id: row.id,
    stream_id: row.stream_id,
    sender_id: row.sender_id,
    sender_username: row.sender_username || '',
    sender_full_name: row.sender_full_name || '',
    sender_avatar_url: row.sender_avatar_url || null,
    sender_role: row.sender_role || 'client',
    sender_company_suffix: row.sender_company_suffix || null,
    is_host: Boolean(talentId && row.sender_id === talentId),
    body: row.body,
    client_id: row.client_id || null,
    created_at: row.created_at,
  }
}

export async function listLiveChatMessages(streamId, viewerId = null, { limit = 50 } = {}) {
  const validStreamId = requireUuid(streamId, 'stream_id')
  await ensureLiveChatSchema()

  const { rows: streamRows } = await query(
    `SELECT id, talent_id, status FROM live_streams WHERE id = $1 LIMIT 1`,
    [validStreamId],
  )
  const stream = streamRows[0]
  if (!stream) throw chatError(404, 'Live stream not found.')

  const cappedLimit = Math.min(100, Math.max(1, Number(limit) || 50))
  const { rows: assocMeta } = await query(`SELECT to_regclass('associate_links') IS NOT NULL AS has_links`)
  const hasLinks = Boolean(assocMeta[0]?.has_links)

  const params = [validStreamId, cappedLimit]
  let blockFilter = ''
  if (viewerId && hasLinks) {
    params.push(viewerId)
    blockFilter = `AND NOT EXISTS (
      SELECT 1 FROM associate_links al
      WHERE al.member_low = LEAST($3::uuid, m.sender_id)
        AND al.member_high = GREATEST($3::uuid, m.sender_id)
        AND al.status = 'blocked'
    )`
  }

  const { rows } = await query(
    `SELECT m.id, m.stream_id, m.sender_id, m.body, m.client_id, m.created_at,
            u.username AS sender_username, u.full_name AS sender_full_name,
            u.avatar_url AS sender_avatar_url, u.role AS sender_role,
            u.company_suffix AS sender_company_suffix
     FROM live_chat_messages m
     JOIN users u ON u.id = m.sender_id
     WHERE m.stream_id = $1
       ${blockFilter}
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT $2`,
    params,
  )

  const messages = rows.reverse().map((row) => mapChatRow(row, stream.talent_id))
  return {
    messages,
    stream_status: stream.status,
    can_chat: ACTIVE_STREAM_STATES.has(stream.status),
  }
}

export async function sendLiveChatMessage(userId, body = {}) {
  const validUserId = requireUuid(userId, 'user_id')
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const text = cleanChatBody(body.body)
  const clientId = cleanClientId(body.client_id)

  await ensureLiveChatSchema()

  const { rows: streamRows } = await query(
    `SELECT id, talent_id, status FROM live_streams WHERE id = $1 LIMIT 1`,
    [streamId],
  )
  const stream = streamRows[0]
  if (!stream) throw chatError(404, 'Live stream not found.')
  if (!ACTIVE_STREAM_STATES.has(stream.status)) {
    throw chatError(409, 'Live chat is closed because this broadcast has ended.')
  }

  if (stream.talent_id !== validUserId) {
    await assertInquireAllowed(validUserId)
    await checkNotBlocked(validUserId, stream.talent_id)
  }

  if (clientId) {
    const { rows: existing } = await query(
      `SELECT m.id, m.stream_id, m.sender_id, m.body, m.client_id, m.created_at,
              u.username AS sender_username, u.full_name AS sender_full_name,
              u.avatar_url AS sender_avatar_url, u.role AS sender_role,
              u.company_suffix AS sender_company_suffix
       FROM live_chat_messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.stream_id = $1 AND m.sender_id = $2 AND m.client_id = $3
       LIMIT 1`,
      [streamId, validUserId, clientId],
    )
    if (existing[0]) {
      return { message: mapChatRow(existing[0], stream.talent_id), already_processed: true }
    }
  }

  const { rows: rateRows } = await query(
    `SELECT COUNT(*)::int AS count
     FROM live_chat_messages
     WHERE stream_id = $1
       AND sender_id = $2
       AND created_at > NOW() - ($3 * INTERVAL '1 second')`,
    [streamId, validUserId, RATE_LIMIT_WINDOW_SECONDS],
  )
  if (Number(rateRows[0]?.count || 0) >= RATE_LIMIT_MAX_MESSAGES) {
    throw chatError(429, 'You are sending messages too quickly. Please wait a moment.')
  }

  let insertedRow = null
  try {
    const { rows: inserted } = await query(
      `INSERT INTO live_chat_messages (stream_id, sender_id, body, client_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, stream_id, sender_id, body, client_id, created_at`,
      [streamId, validUserId, text, clientId],
    )
    insertedRow = inserted[0]
  } catch (err) {
    if (err.code === '23505' && clientId) {
      const { rows: existing } = await query(
        `SELECT m.id, m.stream_id, m.sender_id, m.body, m.client_id, m.created_at,
                u.username AS sender_username, u.full_name AS sender_full_name,
                u.avatar_url AS sender_avatar_url, u.role AS sender_role,
                u.company_suffix AS sender_company_suffix
         FROM live_chat_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.stream_id = $1 AND m.sender_id = $2 AND m.client_id = $3
         LIMIT 1`,
        [streamId, validUserId, clientId],
      )
      if (existing[0]) {
        return { message: mapChatRow(existing[0], stream.talent_id), already_processed: true }
      }
    }
    throw err
  }

  const { rows: userRows } = await query(
    `SELECT username, full_name, avatar_url, role, company_suffix FROM users WHERE id = $1 LIMIT 1`,
    [validUserId],
  )
  const sender = userRows[0] || {}

  const message = mapChatRow(
    {
      ...insertedRow,
      sender_username: sender.username,
      sender_full_name: sender.full_name,
      sender_avatar_url: sender.avatar_url,
      sender_role: sender.role,
      sender_company_suffix: sender.company_suffix,
    },
    stream.talent_id,
  )

  emitLiveEvent(streamId, 'chat:message', { message })
  return { message, already_processed: false }
}

export async function deleteLiveChatMessage(userId, body = {}) {
  const validUserId = requireUuid(userId, 'user_id')
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const messageId = requireUuid(body.message_id, 'message_id')

  await ensureLiveChatSchema()

  const { rows: streamRows } = await query(
    `SELECT id, talent_id FROM live_streams WHERE id = $1 LIMIT 1`,
    [streamId],
  )
  const stream = streamRows[0]
  if (!stream) throw chatError(404, 'Live stream not found.')

  const { rows: msgRows } = await query(
    `SELECT id, sender_id FROM live_chat_messages WHERE id = $1 AND stream_id = $2 LIMIT 1`,
    [messageId, streamId],
  )
  const msg = msgRows[0]
  if (!msg) return { deleted: true, id: messageId }

  if (stream.talent_id !== validUserId && msg.sender_id !== validUserId) {
    throw chatError(403, 'Only the broadcast host or message sender can delete this message.')
  }

  await query(`DELETE FROM live_chat_messages WHERE id = $1 AND stream_id = $2`, [messageId, streamId])
  emitLiveEvent(streamId, 'chat:deleted', { id: messageId, stream_id: streamId })
  return { deleted: true, id: messageId }
}
