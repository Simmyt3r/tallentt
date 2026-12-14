// Path: api/_lib/liveRealtime.js
// Server-side adapter: fans events out to local in-process WebSocket rooms
// and (optionally) to an external real-time relay. Media never passes here.

const listeners = new Set()

export function subscribeLiveEvents(listener) {
  if (typeof listener !== 'function') return () => {}
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function dispatchLocalEvent(event) {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (err) {
      console.error('live realtime local listener error:', err?.message || err)
    }
  }
}

function realtimeConfig() {
  const publishUrl = String(process.env.LIVE_REALTIME_PUBLISH_URL || '').trim()
  if (!publishUrl) return null
  const secret = String(process.env.LIVE_REALTIME_SECRET || '').trim()
  if (!secret) throw new Error('LIVE_REALTIME_SECRET is required when LIVE_REALTIME_PUBLISH_URL is configured.')
  const url = new URL(publishUrl)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('LIVE_REALTIME_PUBLISH_URL must use HTTP(S).')
  if (url.username || url.password) throw new Error('LIVE_REALTIME_PUBLISH_URL must not embed credentials.')
  return { publishUrl: url.toString(), secret }
}

export async function publishLiveEvent(streamId, type, payload = {}) {
  const event = {
    stream_id: streamId,
    type,
    payload,
    at: new Date().toISOString(),
  }
  dispatchLocalEvent(event)

  const config = realtimeConfig()
  if (!config) return listeners.size > 0
  const response = await fetch(config.publishUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(2500),
  })
  if (!response.ok) throw new Error(`Live realtime relay rejected event (${response.status}).`)
  return true
}

export function emitLiveEvent(streamId, type, payload = {}) {
  publishLiveEvent(streamId, type, payload).catch((error) => {
    console.error('live realtime publish failed:', error.message)
  })
}
