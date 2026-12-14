// Path: api/_lib/liveWsServer.js
// Same-port WebSocket server for ChombuTar Live chat and real-time room events.

import { WebSocketServer, WebSocket } from 'ws'
import { getPool, query } from './db.js'
import { getSessionUser } from './auth.js'
import { subscribeLiveEvents } from './liveRealtime.js'
import {
  listLiveChatMessages,
  sendLiveChatMessage,
  deleteLiveChatMessage,
} from './liveChat.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function rejectUpgrade(socket, statusCode, reason) {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`)
  } catch {
    // Ignore socket write errors during teardown.
  }
  socket.destroy()
}

export function attachLiveWebSocketServer(httpServer) {
  const wss = new WebSocketServer({ noServer: true })
  const rooms = new Map() // roomKey (streamId or userId) -> Set<WebSocket>

  const addClient = (roomKey, ws) => {
    let members = rooms.get(roomKey)
    if (!members) {
      members = new Set()
      rooms.set(roomKey, members)
    }
    members.add(ws)
  }

  const removeClient = (roomKey, ws) => {
    const members = rooms.get(roomKey)
    if (!members) return
    members.delete(ws)
    if (members.size === 0) rooms.delete(roomKey)
  }

  const broadcastToRoom = (roomKey, event) => {
    const members = rooms.get(roomKey)
    if (!members || members.size === 0) return
    const serialized = JSON.stringify(event)
    for (const client of members) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized)
      }
    }
  }

  const unsubscribeEvents = subscribeLiveEvents((event) => {
    if (!event?.stream_id) return
    broadcastToRoom(event.stream_id, event)
  })

  const heartbeatInterval = setInterval(() => {
    for (const members of rooms.values()) {
      for (const client of members) {
        if (client.isAlive === false) {
          client.terminate()
          continue
        }
        client.isAlive = false
        try {
          client.ping()
        } catch {
          client.terminate()
        }
      }
    }
  }, 30000)
  heartbeatInterval.unref?.()

  const onUpgrade = async (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost:3000'}`)
      if (url.pathname !== '/ws/live') return

      const session = getSessionUser(req)
      if (!session?.sub) {
        rejectUpgrade(socket, 401, 'Unauthorized')
        return
      }

      const streamId = String(url.searchParams.get('stream_id') || '').trim()
      if (!UUID_RE.test(streamId)) {
        rejectUpgrade(socket, 400, 'Bad Request')
        return
      }

      await getPool()
      const isUserChannel = streamId === session.sub
      let isStreamRoom = false
      if (!isUserChannel) {
        const { rows } = await query(`SELECT id FROM live_streams WHERE id = $1 LIMIT 1`, [streamId])
        if (!rows[0]) {
          rejectUpgrade(socket, 404, 'Not Found')
          return
        }
        isStreamRoom = true
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, {
          userId: session.sub,
          streamId,
          isStreamRoom,
        })
      })
    } catch (err) {
      console.error('WebSocket upgrade failed:', err?.message || err)
      rejectUpgrade(socket, 500, 'Internal Server Error')
    }
  }

  wss.on('connection', async (ws, _req, { userId, streamId, isStreamRoom }) => {
    ws.isAlive = true
    addClient(streamId, ws)

    ws.on('pong', () => {
      ws.isAlive = true
    })

    ws.on('close', () => {
      removeClient(streamId, ws)
    })

    ws.on('error', () => {
      removeClient(streamId, ws)
    })

    if (isStreamRoom) {
      try {
        const init = await listLiveChatMessages(streamId, userId, { limit: 50 })
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            stream_id: streamId,
            type: 'chat:init',
            payload: init,
            at: new Date().toISOString(),
          }))
        }
      } catch {
        // Non-fatal; HTTP fallback still loads initial messages.
      }
    }

    ws.on('message', async (raw) => {
      if (!isStreamRoom) return
      let frame
      try {
        frame = JSON.parse(String(raw || ''))
      } catch {
        return
      }
      if (!frame || typeof frame !== 'object') return

      if (frame.type === 'ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', at: new Date().toISOString() }))
        }
        return
      }

      if (frame.type === 'chat:send') {
        try {
          await sendLiveChatMessage(userId, {
            stream_id: streamId,
            body: frame.body,
            client_id: frame.client_id,
          })
        } catch (err) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
              stream_id: streamId,
              type: 'chat:error',
              payload: {
                client_id: frame.client_id || null,
                message: err?.message || 'Could not send chat message.',
              },
              at: new Date().toISOString(),
            }))
          }
        }
        return
      }

      if (frame.type === 'chat:delete') {
        try {
          await deleteLiveChatMessage(userId, {
            stream_id: streamId,
            message_id: frame.message_id,
          })
        } catch (err) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
              stream_id: streamId,
              type: 'chat:error',
              payload: {
                message_id: frame.message_id || null,
                message: err?.message || 'Could not delete chat message.',
              },
              at: new Date().toISOString(),
            }))
          }
        }
      }
    })
  })

  httpServer.on('upgrade', onUpgrade)

  return {
    close() {
      clearInterval(heartbeatInterval)
      unsubscribeEvents()
      httpServer.off('upgrade', onUpgrade)
      for (const client of wss.clients) {
        try {
          client.close()
        } catch {
          // Ignore close errors.
        }
      }
      wss.close()
    },
  }
}
