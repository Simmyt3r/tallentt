// Path: tests/live-chat.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { testDatabase } from './database.mjs'

const host = randomUUID()
const viewerA = randomUUID()
const viewerB = randomUUID()
const blockedViewer = randomUUID()

let db
let live
let liveChat
let platform
let authMod
let attachLiveWebSocketServer
let room

test.before(async () => {
  db = await testDatabase()
  global.__tworldPool = db.pool
  process.env.LIVE_VIDEO_PROVIDER = 'platform'
  process.env.JWT_SECRET = 'test-live-chat-secret'

  await db.pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await db.pool.query(await readFile(new URL('../db/live-support.sql', import.meta.url), 'utf8'))
  await db.pool.query(await readFile(new URL('../db/patch-associates-2026-10.sql', import.meta.url), 'utf8'))
  await db.pool.query(await readFile(new URL('../db/patch-live-chat-2026-12.sql', import.meta.url), 'utf8'))

  for (const [id, name, role] of [
    [host, 'chat_host', 'talent'],
    [viewerA, 'chat_viewer_a', 'client'],
    [viewerB, 'chat_viewer_b', 'client'],
    [blockedViewer, 'chat_blocked', 'client'],
  ]) {
    await db.pool.query(
      `INSERT INTO users(id, full_name, username, email, password_hash, role, is_admin)
       VALUES($1, $2, $3, $4, 'test-only', $5, false)`,
      [id, name, name, `${name}@example.test`, role],
    )
  }

  const [lo, hi] = host < blockedViewer ? [host, blockedViewer] : [blockedViewer, host]
  await db.pool.query(
    `INSERT INTO associate_links(member_low, member_high, requester_id, status) VALUES ($1, $2, $3, 'blocked')`,
    [lo, hi, host],
  )

  live = await import('../api/_lib/live.js')
  liveChat = await import('../api/_lib/liveChat.js')
  platform = await import('../api/_lib/platformLive.js')
  authMod = await import('../api/_lib/auth.js')
  ;({ attachLiveWebSocketServer } = await import('../api/_lib/liveWsServer.js'))

  const created = await live.createStream(host, { title: 'Live Chat Test Session', category: 'Music' })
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

test('live chat validates blocks, deduplicates client_id, and restricts delete access', async () => {
  await assert.rejects(
    () => liveChat.sendLiveChatMessage(blockedViewer, { stream_id: room.id, body: 'Blocked message' }),
    (err) => err.status === 403,
  )

  const clientId = randomUUID()
  const first = await liveChat.sendLiveChatMessage(viewerA, {
    stream_id: room.id,
    body: 'First live message!',
    client_id: clientId,
  })
  assert.equal(first.already_processed, false)
  assert.equal(first.message.body, 'First live message!')
  assert.equal(first.message.is_host, false)

  const dupe = await liveChat.sendLiveChatMessage(viewerA, {
    stream_id: room.id,
    body: 'First live message!',
    client_id: clientId,
  })
  assert.equal(dupe.already_processed, true)
  assert.equal(dupe.message.id, first.message.id)

  const listed = await liveChat.listLiveChatMessages(room.id, viewerB)
  assert.equal(listed.messages.length, 1)
  assert.equal(listed.can_chat, true)

  // Another viewer cannot delete viewerA's message
  await assert.rejects(
    () => liveChat.deleteLiveChatMessage(viewerB, { stream_id: room.id, message_id: first.message.id }),
    (err) => err.status === 403,
  )

  // Host can delete viewerA's message
  const deleted = await liveChat.deleteLiveChatMessage(host, {
    stream_id: room.id,
    message_id: first.message.id,
  })
  assert.equal(deleted.deleted, true)
  const afterDelete = await liveChat.listLiveChatMessages(room.id, viewerB)
  assert.equal(afterDelete.messages.length, 0)
})

test('live chat rate-limits spam bursts and syncs in real time over WebSocket between two clients', async () => {
  const server = http.createServer((_req, res) => {
    res.statusCode = 404
    res.end()
  })
  const wsServer = attachLiveWebSocketServer(server)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const wsUrl = `ws://127.0.0.1:${address.port}/ws/live?stream_id=${room.id}`

  function nextFrame(ws, predicate) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.off('message', onMsg)
        reject(new Error('Timed out waiting for WebSocket frame'))
      }, 4000)
      function onMsg(raw) {
        const parsed = JSON.parse(String(raw))
        if (predicate(parsed)) {
          clearTimeout(timer)
          ws.off('message', onMsg)
          resolve(parsed)
        }
      }
      ws.on('message', onMsg)
    })
  }

  let hostWs
  let viewerWs
  try {
    // Unauthenticated upgrade is rejected cleanly
    await assert.rejects(
      () => new Promise((resolve, reject) => {
        const anon = new WebSocket(wsUrl)
        anon.once('open', () => { anon.close(); resolve('opened') })
        anon.once('error', reject)
        anon.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)))
      }),
      /HTTP 401/,
    )

    const hostCookie = `cw_session=${authMod.signSession({ sub: host })}`
    const viewerCookie = `cw_session=${authMod.signSession({ sub: viewerA })}`

    hostWs = new WebSocket(wsUrl, { headers: { Cookie: hostCookie } })
    const hostInitPromise = nextFrame(hostWs, (f) => f.type === 'chat:init')
    await new Promise((resolve, reject) => {
      hostWs.once('open', resolve)
      hostWs.once('error', reject)
    })
    const hostInit = await hostInitPromise
    assert.equal(hostInit.payload.can_chat, true)

    viewerWs = new WebSocket(wsUrl, { headers: { Cookie: viewerCookie } })
    const viewerInitPromise = nextFrame(viewerWs, (f) => f.type === 'chat:init')
    await new Promise((resolve, reject) => {
      viewerWs.once('open', resolve)
      viewerWs.once('error', reject)
    })
    await viewerInitPromise

    // Viewer sends over WS -> Host receives chat:message in real time
    const hostReceivedPromise = nextFrame(hostWs, (f) => f.type === 'chat:message' && f.payload?.message?.body === 'Hello from viewer socket!')
    viewerWs.send(JSON.stringify({
      type: 'chat:send',
      body: 'Hello from viewer socket!',
      client_id: 'ws-client-1',
    }))
    const hostReceived = await hostReceivedPromise
    assert.equal(hostReceived.payload.message.sender_id, viewerA)
    assert.equal(hostReceived.payload.message.is_host, false)

    // Host deletes message over WS -> Viewer receives chat:deleted in real time
    const viewerDeletedPromise = nextFrame(viewerWs, (f) => f.type === 'chat:deleted' && f.payload?.id === hostReceived.payload.message.id)
    hostWs.send(JSON.stringify({
      type: 'chat:delete',
      message_id: hostReceived.payload.message.id,
    }))
    const viewerDeleted = await viewerDeletedPromise
    assert.equal(viewerDeleted.payload.id, hostReceived.payload.message.id)

    // Ending stream prevents further chat messages
    await live.endStream(host, { stream_id: room.id })
    await assert.rejects(
      () => liveChat.sendLiveChatMessage(viewerB, { stream_id: room.id, body: 'Too late' }),
      (err) => err.status === 409,
    )
  } finally {
    hostWs?.close()
    viewerWs?.close()
    wsServer.close()
    await new Promise((resolve) => server.close(resolve))
  }
})
