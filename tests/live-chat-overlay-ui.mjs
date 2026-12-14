// Path: tests/live-chat-overlay-ui.mjs
// End-to-end two-browser test verifying real-time WebSocket live chat overlay on
// an active broadcast stream across desktop (1280px) and mobile (390px).
import http from 'node:http'
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { testDatabase } from './database.mjs'
import { optOutPageToursForFixture } from './page-tour-fixture.mjs'

const HOST_ID = '11111111-1111-4111-8111-111111111111'
const VIEWER_ID = '22222222-2222-4222-8222-222222222222'

const database = await testDatabase()
global.__tworldPool = database.pool
process.env.LIVE_VIDEO_PROVIDER = 'platform'
process.env.JWT_SECRET = 'local-live-chat-e2e-secret'

await database.pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
await database.pool.query(await readFile(new URL('../db/live-support.sql', import.meta.url), 'utf8'))
await database.pool.query(await readFile(new URL('../db/patch-associates-2026-10.sql', import.meta.url), 'utf8'))
await database.pool.query(await readFile(new URL('../db/patch-live-interactions-2026-12.sql', import.meta.url), 'utf8'))
await database.pool.query(await readFile(new URL('../db/patch-live-chat-2026-12.sql', import.meta.url), 'utf8'))

await database.pool.query(
  `INSERT INTO users(id, full_name, username, email, password_hash, role, is_admin)
   VALUES
     ($1, 'Adaeze Okafor', 'ada_vocals', 'host@example.test', 'test-only', 'talent', false),
     ($2, 'Tunde Bello', 'tunde_client', 'viewer@example.test', 'test-only', 'client', false)`,
  [HOST_ID, VIEWER_ID],
)

const live = await import('../api/_lib/live.js')
const platform = await import('../api/_lib/platformLive.js')
const { signSession } = await import('../api/_lib/auth.js')
const { attachLiveWebSocketServer } = await import('../api/_lib/liveWsServer.js')
const authHandler = (await import('../api/auth/index.js')).default
const liveHandler = (await import('../api/live/index.js')).default

const created = await live.createStream(HOST_ID, {
  title: 'Evening Acoustic Spotlight',
  category: 'Music',
})
const streamId = created.stream.id
await platform.uploadPlatformSegment(HOST_ID, {
  stream_id: streamId,
  sequence: 1,
  mime_type: 'video/webm;codecs=vp8,opus',
  duration_ms: 2000,
  media: Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(64)]).toString('base64'),
})

const vite = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true, allowedHosts: true, hmr: false, ws: false },
  appType: 'spa',
})

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    if (url.pathname === '/api/__test/login') {
      const who = url.searchParams.get('who') === 'host' ? HOST_ID : VIEWER_ID
      res.setHeader('Set-Cookie', `cw_session=${signSession({ sub: who })}; Path=/; HttpOnly; SameSite=Lax`)
      res.writeHead(302, { Location: `/live/stage/${streamId}` })
      res.end()
      return
    }
    if (url.pathname === '/api/auth' || url.pathname === '/api/live') {
      req.query = Object.fromEntries(url.searchParams)
      res.status = (code) => {
        res.statusCode = code
        return res
      }
      res.json = (body) => {
        if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify(body))
      }
      if (url.pathname === '/api/auth') return await authHandler(req, res)
      return await liveHandler(req, res)
    }
    vite.middlewares(req, res, () => {
      res.statusCode = 404
      res.end('Not found')
    })
  } catch (err) {
    console.error(err)
    res.statusCode = 500
    res.end('Error')
  }
})

const wsServer = attachLiveWebSocketServer(server)
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const origin = `http://127.0.0.1:${port}`

let browser
const pageErrors = []
try {
  await mkdir('test-results', { recursive: true })
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })

  const hostContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const viewerContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await optOutPageToursForFixture(hostContext)
  await optOutPageToursForFixture(viewerContext)

  const hostPage = await hostContext.newPage()
  const viewerPage = await viewerContext.newPage()
  hostPage.on('pageerror', (e) => pageErrors.push(`host: ${e.message}`))
  viewerPage.on('pageerror', (e) => pageErrors.push(`viewer: ${e.message}`))

  await Promise.all([
    hostPage.goto(`${origin}/api/__test/login?who=host`),
    viewerPage.goto(`${origin}/api/__test/login?who=viewer`),
  ])

  for (const page of [hostPage, viewerPage]) {
    await page.getByRole('region', { name: 'Live chat', exact: true }).waitFor()
    await page.locator('[title="Real-time WebSocket connected"]').waitFor()
  }

  // Check layout & zero horizontal overflow on both desktop (1280) and mobile (390)
  for (const [label, page] of [['desktop', hostPage], ['mobile', viewerPage]]) {
    const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    assert.equal(noOverflow, true, `Horizontal overflow detected on ${label}`)
  }

  // 1) Viewer (mobile 390px) sends message -> appears immediately in Host (desktop 1280px) overlay
  await viewerPage.getByLabel('Live chat message', { exact: true }).fill('Sounding crisp from Lagos!')
  await viewerPage.getByRole('button', { name: 'Send live chat message', exact: true }).click()

  await hostPage.getByRole('log', { name: 'Live chat messages', exact: true })
    .getByText('Sounding crisp from Lagos!', { exact: true })
    .waitFor({ timeout: 5000 })

  // 2) Host replies -> appears in Viewer overlay with Host badge
  await hostPage.getByLabel('Live chat message', { exact: true }).fill('Welcome to the live session!')
  await hostPage.getByRole('button', { name: 'Send live chat message', exact: true }).click()

  const viewerLog = viewerPage.getByRole('log', { name: 'Live chat messages', exact: true })
  await viewerLog.getByText('Welcome to the live session!', { exact: true }).waitFor({ timeout: 5000 })
  await viewerLog.getByText('Host', { exact: true }).waitFor({ timeout: 5000 })

  // Save desktop and mobile overlay screenshots for visual verification
  await hostPage.screenshot({ path: 'test-results/live-chat-overlay-desktop.png', fullPage: true })
  await viewerPage.screenshot({ path: 'test-results/live-chat-overlay-mobile.png', fullPage: true })

  // 3) Host collapses chat, receives unread badge, expands again
  await hostPage.getByRole('button', { name: 'Hide live chat', exact: true }).click()
  assert.equal(await hostPage.getByRole('region', { name: 'Live chat', exact: true }).count(), 0)

  await viewerPage.getByLabel('Live chat message', { exact: true }).fill('Encore next!')
  await viewerPage.getByRole('button', { name: 'Send live chat message', exact: true }).click()

  const showBtn = hostPage.getByRole('button', { name: 'Show live chat', exact: true })
  await showBtn.getByText('1', { exact: true }).waitFor({ timeout: 5000 })
  await showBtn.click()
  await hostPage.getByRole('log', { name: 'Live chat messages', exact: true })
    .getByText('Encore next!', { exact: true })
    .waitFor()

  // 4) Host deletes Viewer's latest message -> disappears in Viewer overlay in real time
  const hostMessageRow = hostPage.getByRole('log', { name: 'Live chat messages', exact: true })
    .locator('div')
    .filter({ hasText: 'Encore next!' })
    .first()
  await hostMessageRow.getByRole('button', { name: 'Delete chat message', exact: true }).click()

  await viewerLog.getByText('Encore next!', { exact: true }).waitFor({ state: 'detached', timeout: 5000 })

  // 5) Ending the stream removes the active live chat overlay
  await live.endStream(HOST_ID, { stream_id: streamId })
  await viewerPage.getByRole('region', { name: 'Live chat', exact: true }).waitFor({ state: 'detached', timeout: 5000 })

  assert.deepEqual(pageErrors, [])
  console.log('Real-time live chat overlay E2E checks passed across desktop (1280px) & mobile (390px).')
} finally {
  await browser?.close()
  wsServer.close()
  await new Promise((resolve) => server.close(resolve))
  await vite.close()
  await database.close()
}
