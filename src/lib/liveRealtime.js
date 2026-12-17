// Path: src/lib/liveRealtime.js
// Browser-side WebSocket interaction channel. Never carries audio/video media.

function isPlaceholderWsHost(hostname) {
  const host = String(hostname || '').toLowerCase()
  return (
    !host ||
    host.endsWith('.example.com') ||
    host.endsWith('.example.org') ||
    host.endsWith('.invalid') ||
    host.startsWith('your-live-realtime')
  )
}

function makeUrl(streamId) {
  const raw = String(import.meta.env.VITE_LIVE_WS_URL || '').trim()
  if (raw) {
    try {
      const url = new URL(raw)
      if (!isPlaceholderWsHost(url.hostname)) {
        if (!['ws:', 'wss:'].includes(url.protocol)) return null
        url.searchParams.set('stream_id', streamId)
        return url.toString()
      }
    } catch {
      // Fall back to same-origin /ws/live when VITE_LIVE_WS_URL is invalid.
    }
  }
  if (typeof window === 'undefined' || !window.location?.host) return null
  if (!['http:', 'https:'].includes(window.location.protocol)) return null
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const url = new URL(`${wsProtocol}//${window.location.host}/ws/live`)
  url.searchParams.set('stream_id', streamId)
  return url.toString()
}

export function connectLiveRealtime(streamId, { onEvent, onState } = {}) {
  const url = makeUrl(streamId)
  if (!url || typeof WebSocket === 'undefined') {
    onState?.('disabled')
    return { close() {}, send() { return false } }
  }

  let socket = null
  let closed = false
  let everConnected = false
  let retry = 0
  let timer = null

  const scheduleReconnect = () => {
    if (closed) return
    clearTimeout(timer)
    // If initial WS handshake never succeeded (e.g. static preview without WS upgrade),
    // gracefully fall back to HTTP polling after 2 quick attempts.
    if (!everConnected && retry >= 2) {
      onState?.('disabled')
      return
    }
    const delay = Math.min(10000, 750 * (2 ** Math.min(retry, 4)))
    retry += 1
    onState?.('reconnecting')
    timer = setTimeout(connect, delay)
  }

  const connect = () => {
    if (closed) return
    onState?.(retry ? 'reconnecting' : 'connecting')
    try {
      socket = new WebSocket(url)
    } catch {
      scheduleReconnect()
      return
    }
    socket.addEventListener('open', () => {
      everConnected = true
      retry = 0
      onState?.('connected')
    })
    socket.addEventListener('message', (event) => {
      try {
        const message = JSON.parse(event.data)
        if (message?.stream_id && message.stream_id !== streamId) return
        onEvent?.(message)
      } catch {
        // Ignore malformed frames.
      }
    })
    socket.addEventListener('close', scheduleReconnect)
    socket.addEventListener('error', () => {
      try {
        socket?.close()
      } catch {
        // Ignore close errors.
      }
    })
  }

  connect()
  return {
    send(payload) {
      if (closed || !socket || socket.readyState !== WebSocket.OPEN) return false
      try {
        socket.send(JSON.stringify(payload))
        return true
      } catch {
        return false
      }
    },
    close() {
      closed = true
      clearTimeout(timer)
      try {
        socket?.close()
      } catch {
        // Ignore close errors.
      }
    },
  }
}
