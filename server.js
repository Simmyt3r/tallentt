import http from 'node:http'
import crypto from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPool } from './api/_lib/db.js'
import { attachLiveWebSocketServer } from './api/_lib/liveWsServer.js'

const handlerCache = new Map()
async function loadHandler(key, loader) {
  if (!handlerCache.has(key)) {
    handlerCache.set(
      key,
      loader().then((mod) => mod.default),
    )
  }
  return handlerCache.get(key)
}

function resolveDevJwtSecret() {
  const existing = String(process.env.JWT_SECRET || '').trim()
  if (existing && existing !== 'replace_with_a_64_character_random_secret') {
    return existing
  }
  if (process.env.NODE_ENV !== 'production') {
    const devSecretPath = '/tmp/.chombutar_dev_jwt_secret'
    try {
      const saved = readFileSync(devSecretPath, 'utf8').trim()
      if (saved.length >= 32) return saved
    } catch {
      // First run in this container; generate and persist a random dev secret.
    }
    const generated = crypto.randomBytes(32).toString('hex')
    try {
      writeFileSync(devSecretPath, generated, { mode: 0o600 })
    } catch {
      // Ignore if /tmp is read-only.
    }
    return generated
  }
  return crypto.randomBytes(32).toString('hex')
}

process.env.JWT_SECRET = resolveDevJwtSecret()

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const distDir = resolve(__dirname, 'dist')
const isProd = process.env.NODE_ENV === 'production'

function readCliOption(names) {
  const args = process.argv.slice(2)
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    for (const name of names) {
      if (arg === name) {
        const next = args[i + 1]
        if (next && !next.startsWith('-')) return next
        return true
      }
      if (arg.startsWith(`${name}=`)) {
        return arg.slice(name.length + 1)
      }
    }
  }
  return null
}

function resolvePort() {
  const cliPort = Number(readCliOption(['--port', '-p']))
  if (Number.isInteger(cliPort) && cliPort > 0) return cliPort

  const envPort = Number(process.env.PORT)
  const nginxPort = Number(process.env.NGINX_PORT)
  if (Number.isInteger(envPort) && envPort > 0 && envPort !== nginxPort) {
    return envPort
  }

  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT)
  if (Number.isInteger(defaultAppPort) && defaultAppPort > 0) return defaultAppPort
  return 3000
}

function resolveHost() {
  const cliHost = readCliOption(['--host', '-H'])
  if (typeof cliHost === 'string' && cliHost.trim()) return cliHost.trim()
  if (cliHost === true) return '0.0.0.0'
  return process.env.HOST || '0.0.0.0'
}

const port = resolvePort()
const host = resolveHost()

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

function adaptResponseForIframeCookies(req, res) {
  const rawProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase()
  const proto = rawProto.split(',')[0].trim()
  const isHttps = proto === 'https' || req.socket?.encrypted === true
  if (!isHttps) return
  const origSetHeader = res.setHeader.bind(res)
  res.setHeader = (name, value) => {
    if (String(name).toLowerCase() === 'set-cookie') {
      const rewrite = (cookie) => {
        let updated = String(cookie).replace(/SameSite=Lax/gi, 'SameSite=None')
        if (!/;\s*Secure\b/i.test(updated)) updated += '; Secure'
        return updated
      }
      value = Array.isArray(value) ? value.map(rewrite) : rewrite(value)
    }
    return origSetHeader(name, value)
  }
}

async function routeApi(req, res, pathname, url) {
  await getPool()
  req.query = Object.fromEntries(url.searchParams)
  res.status = (code) => {
    res.statusCode = code
    return res
  }
  res.json = (body) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(body))
  }

  adaptResponseForIframeCookies(req, res)

  if (pathname === '/api/auth') {
    const authHandler = await loadHandler('auth', () => import('./api/auth/index.js'))
    return authHandler(req, res)
  }
  if (pathname === '/api/admin') {
    const adminHandler = await loadHandler('admin', () => import('./api/admin/index.js'))
    return adminHandler(req, res)
  }
  if (pathname === '/api/escrows') {
    const escrowsHandler = await loadHandler('escrows', () => import('./api/escrows/index.js'))
    return escrowsHandler(req, res)
  }
  const escrowMatch = pathname.match(/^\/api\/escrows\/([^/]+)\/([^/]+)$/)
  if (escrowMatch) {
    req.query.id = decodeURIComponent(escrowMatch[1])
    req.query.action = decodeURIComponent(escrowMatch[2])
    const escrowActionHandler = await loadHandler('escrowAction', () => import('./api/escrows/[id]/[action].js'))
    return escrowActionHandler(req, res)
  }
  if (pathname === '/api/hats') {
    const hatsHandler = await loadHandler('hats', () => import('./api/hats/index.js'))
    return hatsHandler(req, res)
  }
  const hatMatch = pathname.match(/^\/api\/hats\/([^/]+)$/)
  if (hatMatch) {
    req.query.id = decodeURIComponent(hatMatch[1])
    const hatByIdHandler = await loadHandler('hatById', () => import('./api/hats/[id].js'))
    return hatByIdHandler(req, res)
  }
  if (pathname === '/api/live') {
    const liveHandler = await loadHandler('live', () => import('./api/live/index.js'))
    return liveHandler(req, res)
  }
  if (pathname === '/api/showroom') {
    const showroomHandler = await loadHandler('showroom', () => import('./api/showroom/index.js'))
    return showroomHandler(req, res)
  }
  const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/)
  if (userMatch) {
    req.query.username = decodeURIComponent(userMatch[1])
    const userByUsernameHandler = await loadHandler('userByUsername', () => import('./api/users/[username].js'))
    return userByUsernameHandler(req, res)
  }
  if (pathname === '/api/vibes') {
    const vibesHandler = await loadHandler('vibes', () => import('./api/vibes/index.js'))
    return vibesHandler(req, res)
  }
  if (pathname === '/api/monetization') {
    const monetizationHandler = await loadHandler('monetization', () => import('./api/monetization/index.js'))
    return monetizationHandler(req, res)
  }
  if (pathname === '/api/ecosystem') {
    const ecosystemHandler = await loadHandler('ecosystem', () => import('./api/ecosystem/index.js'))
    return ecosystemHandler(req, res)
  }
  if (pathname === '/api/business') {
    req.query.domain = 'business'
    const ecosystemHandler = await loadHandler('ecosystem', () => import('./api/ecosystem/index.js'))
    return ecosystemHandler(req, res)
  }
  if (pathname === '/api/asoo') {
    req.query.domain = 'asoo'
    const ecosystemHandler = await loadHandler('ecosystem', () => import('./api/ecosystem/index.js'))
    return ecosystemHandler(req, res)
  }

  res.statusCode = 404
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify({ error: 'API route not found' }))
}

async function serveDistStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname
  const candidate = resolve(join(distDir, safePath))
  if (candidate.startsWith(distDir)) {
    try {
      const info = await stat(candidate)
      if (info.isFile()) {
        const ext = extname(candidate).toLowerCase()
        res.statusCode = 200
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream')
        res.end(await readFile(candidate))
        return
      }
    } catch {
      // fall through to SPA index.html
    }
  }
  const indexHtml = await readFile(join(distDir, 'index.html'))
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(indexHtml)
}

async function start() {
  let vite = null
  const vitePromise = !isProd
    ? import('vite').then(({ createServer }) =>
        createServer({
          server: { middlewareMode: true, allowedHosts: true, hmr: false, ws: false },
          appType: 'spa',
        }),
      ).then((instance) => {
        vite = instance
        return instance
      })
    : Promise.resolve(null)

  const server = http.createServer(async (req, res) => {
    try {
      const rawHost = String(req.headers.host || 'localhost:3000').split(',')[0].trim() || 'localhost:3000'
      let url
      try {
        url = new URL(req.url || '/', `http://${rawHost}`)
      } catch {
        url = new URL(req.url || '/', 'http://localhost:3000')
      }
      const pathname = url.pathname.replace(/\/+$/, '') || '/'

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        await routeApi(req, res, pathname, url)
        return
      }

      const activeVite = vite || (await vitePromise)
      if (activeVite) {
        activeVite.middlewares(req, res, () => {
          res.statusCode = 404
          res.end('Not found')
        })
        return
      }

      await serveDistStatic(req, res, url.pathname)
    } catch (err) {
      console.error('Server error:', err)
      if (!res.headersSent) {
        res.statusCode = 500
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ error: 'Internal server error' }))
      }
    }
  })

  const liveWs = attachLiveWebSocketServer(server)

  server.on('error', (err) => {
    console.error('Failed to bind server:', err)
    process.exit(1)
  })

  server.listen(port, host, () => {
    console.log(`ChombuTar listening on http://${host}:${port}`)
    vitePromise.catch((err) => {
      console.error('Vite dev server initialization failed:', err)
      return null
    })
    const timer = setTimeout(() => {
      getPool().catch((err) => {
        console.error('Background pool warm-up failed:', err)
      })
    }, 50)
    timer.unref?.()
  })

  const shutdown = async () => {
    liveWs?.close?.()
    server.closeIdleConnections?.()
    server.closeAllConnections?.()
    await Promise.race([
      new Promise((resolveClose) => server.close(resolveClose)),
      new Promise((resolveTimeout) => setTimeout(resolveTimeout, 500)),
    ])
    const activeVite = vite || (await Promise.race([
      vitePromise.catch(() => null),
      new Promise((resolveTimeout) => setTimeout(() => resolveTimeout(null), 300)),
    ]))
    if (activeVite) {
      await Promise.race([
        activeVite.close().catch(() => {}),
        new Promise((resolveTimeout) => setTimeout(resolveTimeout, 800)),
      ])
    }
    process.exit(0)
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}

start().catch((err) => {
  console.error('Failed to start server:', err)
  process.exit(1)
})
