// Ephemeral peer-to-peer WebRTC signaling for any inbox conversation
// (Bento deals, Associate chats, and Employment threads).
import { createHmac } from 'node:crypto'
import { query, getClient } from './db.js'
import { notifyUser } from './notifications.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/i
const KINDS = new Set(['bento', 'associates', 'employment'])
const bad = (status, message) => Object.assign(new Error(message), { status })

const requireUuid = (value, label = 'identifier') => {
  if (!UUID.test(String(value || ''))) throw bad(400, `Invalid ${label}.`)
  return String(value)
}

const requireKind = (value) => {
  const kind = String(value || '').trim().toLowerCase()
  if (!KINDS.has(kind)) throw bad(400, 'Choose bento, associates, or employment.')
  return kind
}

let tablesReadyPromise = null
async function ensureTables() {
  if (!tablesReadyPromise) {
    tablesReadyPromise = (async () => {
      const { rows } = await query("SELECT to_regclass('chat_calls') AS calls_tbl, to_regclass('chat_call_signals') AS sig_tbl")
      if (rows[0]?.calls_tbl && rows[0]?.sig_tbl) return
      await query(`
        CREATE TABLE IF NOT EXISTS chat_calls (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          thread_kind TEXT NOT NULL CHECK (thread_kind IN ('bento','associates','employment')),
          thread_id UUID NOT NULL,
          caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          callee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          mode TEXT NOT NULL CHECK (mode IN ('audio','video')),
          status TEXT NOT NULL DEFAULT 'ringing'
            CHECK (status IN ('ringing','accepted','declined','ended','expired')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          accepted_at TIMESTAMPTZ,
          ended_at TIMESTAMPTZ,
          expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '60 seconds'),
          CHECK (caller_id <> callee_id)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_calls_active
          ON chat_calls(thread_kind, thread_id) WHERE status IN ('ringing','accepted');
        CREATE INDEX IF NOT EXISTS idx_chat_calls_cleanup
          ON chat_calls(expires_at, status);
        CREATE TABLE IF NOT EXISTS chat_call_signals (
          id BIGSERIAL PRIMARY KEY,
          call_id UUID NOT NULL REFERENCES chat_calls(id) ON DELETE CASCADE,
          sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('offer','answer','ice')),
          payload JSONB NOT NULL CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text) <= 20000),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_chat_call_signals ON chat_call_signals(call_id, id);
      `)
    })().catch((err) => {
      tablesReadyPromise = null
      throw err
    })
  }
  await tablesReadyPromise
}

async function closeExpired() {
  await query(`UPDATE chat_calls SET status='expired', ended_at=NOW()
    WHERE status IN ('ringing','accepted') AND expires_at < NOW()`)
  await query(`DELETE FROM chat_call_signals WHERE call_id IN (
    SELECT id FROM chat_calls WHERE status='expired')`)
  await query(`DELETE FROM chat_calls WHERE status IN ('expired','ended','declined')
    AND ended_at < NOW() - INTERVAL '30 days'`)
}

function turnServers(userId) {
  const servers = [{ urls: 'stun:stun.l.google.com:19302' }]
  const raw = process.env.TURN_URLS || ''
  const secret = process.env.TURN_SHARED_SECRET
  const urls = raw.split(',').map((s) => s.trim()).filter((s) => /^(turn|turns):[^ ]{3,150}$/.test(s)).slice(0, 3)
  if (secret && urls.length) {
    const username = `${Math.floor(Date.now() / 1000) + 7200}:${userId}`
    servers.push({ urls, username, credential: createHmac('sha1', secret).update(username).digest('base64') })
  }
  return servers
}

async function resolveParticipant(db, userId, kind, threadId) {
  requireKind(kind)
  requireUuid(threadId, 'conversation identifier')
  let peerId = null
  let threadBlocked = false

  if (kind === 'bento') {
    const { rows } = await db.query(
      `SELECT client_id, talent_id FROM escrows WHERE id=$1 AND (client_id=$2 OR talent_id=$2) LIMIT 1`,
      [threadId, userId],
    )
    if (!rows[0]) throw bad(404, 'Conversation not found.')
    peerId = rows[0].client_id === userId ? rows[0].talent_id : rows[0].client_id
  } else if (kind === 'associates') {
    const { rows } = await db.query(
      `SELECT initiator_id, recipient_id, status FROM community_threads
       WHERE id=$1 AND (initiator_id=$2 OR recipient_id=$2) LIMIT 1`,
      [threadId, userId],
    )
    if (!rows[0]) throw bad(404, 'Conversation not found.')
    peerId = rows[0].initiator_id === userId ? rows[0].recipient_id : rows[0].initiator_id
    threadBlocked = rows[0].status === 'blocked'
  } else {
    const { rows } = await db.query(
      `SELECT employer_id, talent_id FROM employment_agreements
       WHERE id=$1 AND (employer_id=$2 OR (talent_id=$2 AND status<>'draft' AND employer_accepted_at IS NOT NULL)) LIMIT 1`,
      [threadId, userId],
    )
    if (!rows[0]) throw bad(404, 'Conversation not found.')
    peerId = rows[0].employer_id === userId ? rows[0].talent_id : rows[0].employer_id
  }

  const { rows: relTable } = await db.query("SELECT to_regclass('associate_links') AS present")
  if (relTable[0]?.present) {
    const { rows: blockedRows } = await db.query(
      `SELECT 1 FROM associate_links
       WHERE member_low=LEAST($1::uuid,$2::uuid) AND member_high=GREATEST($1::uuid,$2::uuid) AND status='blocked'
       LIMIT 1`,
      [userId, peerId],
    )
    if (blockedRows.length) threadBlocked = true
  }

  return { peerId, threadBlocked }
}

function threadLinkUrl(kind, threadId) {
  if (kind === 'bento') return `/inbox?escrow=${threadId}`
  if (kind === 'employment') return `/inbox?employment=${threadId}&view=chat`
  return `/inbox?thread=${threadId}`
}

export async function getChatCall(userId, kind, threadId, after = 0) {
  await ensureTables()
  await closeExpired()
  const cleanKind = requireKind(kind)
  const cleanThreadId = requireUuid(threadId, 'conversation identifier')
  const seq = Number(after || 0)
  if (!Number.isSafeInteger(seq) || seq < 0) throw bad(400, 'Invalid call cursor.')
  await resolveParticipant({ query }, userId, cleanKind, cleanThreadId)
  const { rows } = await query(
    `SELECT c.id, c.thread_kind, c.thread_id, c.caller_id, c.callee_id,
            c.mode, c.status, c.created_at, c.accepted_at, c.expires_at
     FROM chat_calls c
     WHERE c.thread_kind=$1 AND c.thread_id=$2 AND c.status IN ('ringing','accepted')
       AND (c.caller_id=$3 OR c.callee_id=$3)
     ORDER BY c.created_at DESC LIMIT 1`,
    [cleanKind, cleanThreadId, userId],
  )
  const call = rows[0] || null
  if (!call) return { call: null, signals: [], cursor: seq }
  const { rows: signals } = await query(
    `SELECT id, sender_id, kind, payload
     FROM chat_call_signals WHERE call_id=$1 AND id>$2 ORDER BY id LIMIT 100`,
    [call.id, seq],
  )
  return { call, signals, cursor: signals.at(-1)?.id || seq, iceServers: turnServers(userId) }
}

export async function chatCallAction(userId, body) {
  await ensureTables()
  await closeExpired()
  const action = String(body?.action || '')
  if (action === 'start_chat_call') {
    const mode = body.mode
    if (!['audio', 'video'].includes(mode)) throw bad(400, 'Choose audio or video calling.')
    const kind = requireKind(body.kind)
    const threadId = requireUuid(body.thread_id, 'conversation identifier')
    const client = await getClient()
    let newCallId
    let peerId
    try {
      await client.query('BEGIN')
      const resolved = await resolveParticipant(client, userId, kind, threadId)
      if (resolved.threadBlocked) throw bad(403, 'Calls are unavailable because this subscriber is blocked.')
      peerId = resolved.peerId
      const { rows } = await client.query(
        `INSERT INTO chat_calls (thread_kind, thread_id, caller_id, callee_id, mode)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING RETURNING id`,
        [kind, threadId, userId, peerId, mode],
      )
      if (!rows.length) throw bad(409, 'A call is already active for this conversation.')
      newCallId = rows[0].id
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
    await notifyUser({
      userId: peerId,
      type: 'deal_call',
      title: mode === 'video' ? 'Incoming video call' : 'Incoming audio call',
      body: 'Open your inbox conversation to answer. Calls expire if unanswered.',
      linkUrl: threadLinkUrl(kind, threadId),
      metadata: { thread_kind: kind, thread_id: threadId, call_id: newCallId },
    })
    return { id: newCallId }
  }

  const callId = requireUuid(body.call_id, 'call identifier')
  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT * FROM chat_calls WHERE id=$1 AND (caller_id=$2 OR callee_id=$2) FOR UPDATE`,
      [callId, userId],
    )
    const call = rows[0]
    if (!call) throw bad(404, 'Call not found.')

    if (action === 'end_chat_call' || action === 'decline_chat_call') {
      const target = action === 'decline_chat_call' ? 'declined' : 'ended'
      if (action === 'decline_chat_call' && call.callee_id !== userId) {
        throw bad(403, 'Only the recipient may decline.')
      }
      if (['ringing', 'accepted'].includes(call.status)) {
        await client.query(`UPDATE chat_calls SET status=$2, ended_at=NOW() WHERE id=$1`, [callId, target])
        await client.query('DELETE FROM chat_call_signals WHERE call_id=$1', [callId])
      }
    } else if (action === 'accept_chat_call') {
      if (call.callee_id !== userId) throw bad(403, 'Only the recipient may answer this call.')
      if (call.status !== 'ringing' || new Date(call.expires_at) <= new Date()) {
        throw bad(409, 'This call is no longer ringing.')
      }
      const resolved = await resolveParticipant(client, userId, call.thread_kind, call.thread_id)
      if (resolved.threadBlocked) throw bad(403, 'Calls are unavailable because this subscriber is blocked.')
      await client.query(
        `UPDATE chat_calls SET status='accepted', accepted_at=NOW(), expires_at=NOW()+INTERVAL '2 hours' WHERE id=$1`,
        [callId],
      )
    } else if (action === 'chat_call_signal') {
      if (!['ringing', 'accepted'].includes(call.status)) throw bad(409, 'Call is no longer active.')
      const signalKind = body.kind
      if (!['offer', 'answer', 'ice'].includes(signalKind)) throw bad(400, 'Invalid call signal.')
      if (signalKind === 'offer' && userId !== call.caller_id) throw bad(403, 'Only the caller may create an offer.')
      if (signalKind === 'answer' && (userId !== call.callee_id || call.status !== 'accepted')) {
        throw bad(403, 'Only the answering participant may send an answer.')
      }
      const payload = body.payload
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || JSON.stringify(payload).length > 16000) {
        throw bad(422, 'Call signal is too large or malformed.')
      }
      if ((signalKind === 'offer' || signalKind === 'answer') &&
        (payload.type !== signalKind || typeof payload.sdp !== 'string' || payload.sdp.length > 15000)) {
        throw bad(422, 'Invalid session description.')
      }
      if (signalKind === 'ice' &&
        (typeof payload.candidate !== 'string' || payload.candidate.length > 4000)) {
        throw bad(422, 'Invalid ICE candidate.')
      }
      const { rows: count } = await client.query('SELECT COUNT(*)::int AS n FROM chat_call_signals WHERE call_id=$1', [callId])
      if (count[0].n >= 250) throw bad(429, 'Call signaling limit reached. Reconnect to start a new call.')
      await client.query(
        'INSERT INTO chat_call_signals(call_id, sender_id, kind, payload) VALUES($1,$2,$3,$4::jsonb)',
        [callId, userId, signalKind, JSON.stringify(payload)],
      )
    } else {
      throw bad(400, 'Unknown call action.')
    }
    await client.query('COMMIT')
    return { ok: true }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}
