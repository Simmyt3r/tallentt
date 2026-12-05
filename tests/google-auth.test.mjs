import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import jwt from 'jsonwebtoken'
import { testDatabase } from './database.mjs'

let db, pool, handler, setGoogleTokenVerifierForTesting, verifySession

before(async () => {
  process.env.JWT_SECRET = 'google-auth-test-secret'
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool
  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  handler = (await import('../api/auth/index.js')).default
  ;({ setGoogleTokenVerifierForTesting } = await import('../api/_lib/googleAuth.js'))
  ;({ verifySession } = await import('../api/_lib/auth.js'))
})

after(async () => {
  setGoogleTokenVerifierForTesting?.(null)
  await db?.close()
  delete global.__tworldPool
})

async function callGoogleAuth(body) {
  const req = Readable.from([Buffer.from(JSON.stringify({ action: 'google_auth', ...body }))])
  Object.assign(req, { method: 'POST', url: '/api/auth', headers: { host: 'localhost' } })
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v },
    end(raw) { this.body = JSON.parse(raw) },
  }
  await handler(req, res)
  return res
}

function cookieValue(setCookieHeader, name) {
  const match = String(setCookieHeader || '').match(new RegExp(`${name}=([^;]+)`))
  return match ? match[1] : null
}

test('rejects missing, invalid, or unverified Google ID tokens without creating accounts or sessions', async () => {
  const missing = await callGoogleAuth({})
  assert.equal(missing.statusCode, 400)
  assert.equal(missing.headers['Set-Cookie'], undefined)

  setGoogleTokenVerifierForTesting(async () => {
    throw new Error('bad signature')
  })
  const badSig = await callGoogleAuth({ idToken: 'bad-token' })
  assert.equal(badSig.statusCode, 401)
  assert.equal(badSig.headers['Set-Cookie'], undefined)

  setGoogleTokenVerifierForTesting(async () => {
    throw Object.assign(new Error('Firebase ID token has expired'), { code: 'auth/id-token-expired' })
  })
  const expired = await callGoogleAuth({ idToken: 'expired-token' })
  assert.equal(expired.statusCode, 401)
  assert.match(expired.body.error, /expired/i)
  assert.equal(expired.headers['Set-Cookie'], undefined)

  setGoogleTokenVerifierForTesting(async () => ({
    sub: 'google-uid-1',
    email: 'unverified@example.test',
    email_verified: false,
    name: 'Unverified User',
    firebase: { sign_in_provider: 'google.com' },
  }))
  const unverified = await callGoogleAuth({ idToken: 'valid-format-token' })
  assert.equal(unverified.statusCode, 403)
  assert.equal(unverified.headers['Set-Cookie'], undefined)

  setGoogleTokenVerifierForTesting(async () => ({
    sub: 'uid-2',
    email: 'passworduser@example.test',
    email_verified: true,
    firebase: { sign_in_provider: 'password' },
  }))
  const wrongProvider = await callGoogleAuth({ idToken: 'password-provider-token' })
  assert.equal(wrongProvider.statusCode, 403)
  assert.equal(wrongProvider.headers['Set-Cookie'], undefined)
})

test('prompts onboarding for first-time Google user, validates role/terms/username, then creates account and sets httpOnly session', async () => {
  setGoogleTokenVerifierForTesting(async () => ({
    sub: 'google-uid-new-1',
    email: 'Ada.Okafor@example.test',
    email_verified: true,
    name: 'Ada Okafor',
    picture: 'https://lh3.googleusercontent.com/a/ada-avatar',
    firebase: { sign_in_provider: 'google.com' },
  }))

  const promptRes = await callGoogleAuth({ idToken: 'token-new-user' })
  assert.equal(promptRes.statusCode, 200)
  assert.equal(promptRes.body.needsOnboarding, true)
  assert.equal(promptRes.body.profile.email, 'ada.okafor@example.test')
  assert.equal(promptRes.body.profile.fullName, 'Ada Okafor')
  assert.match(promptRes.body.profile.suggestedUsername, /^[A-Za-z0-9._-]{3,30}$/)
  assert.equal(promptRes.headers['Set-Cookie'], undefined)

  const noAgree = await callGoogleAuth({
    idToken: 'token-new-user',
    fullName: 'Ada Okafor',
    username: 'ada_okafor',
    role: 'talent',
    agreed: false,
  })
  assert.equal(noAgree.statusCode, 400)

  const invalidRole = await callGoogleAuth({
    idToken: 'token-new-user',
    fullName: 'Ada Okafor',
    username: 'ada_okafor',
    role: 'admin',
    agreed: true,
  })
  assert.equal(invalidRole.statusCode, 400)

  const reservedName = await callGoogleAuth({
    idToken: 'token-new-user',
    fullName: 'Ada Okafor',
    username: 'admin',
    role: 'talent',
    agreed: true,
  })
  assert.equal(reservedName.statusCode, 409)

  const created = await callGoogleAuth({
    idToken: 'token-new-user',
    fullName: 'Ada Okafor',
    username: 'ada_okafor',
    role: 'talent',
    agreed: true,
  })
  assert.equal(created.statusCode, 201, JSON.stringify(created.body))
  assert.equal(created.body.user.email, 'ada.okafor@example.test')
  assert.equal(created.body.user.username, 'ada_okafor')
  assert.equal(created.body.user.role, 'talent')
  assert.equal(created.body.user.isAdmin, false)
  assert.equal(created.body.user.avatarUrl, 'https://lh3.googleusercontent.com/a/ada-avatar')

  const sessionToken = cookieValue(created.headers['Set-Cookie'], 'cw_session')
  assert.ok(sessionToken)
  assert.equal(verifySession(sessionToken)?.sub, created.body.user.id)

  const dbCheck = await pool.query('SELECT role, lga, password_hash FROM users WHERE id = $1', [created.body.user.id])
  assert.equal(dbCheck.rows[0].role, 'talent')
  assert.equal(dbCheck.rows[0].lga, null)
  assert.ok(dbCheck.rows[0].password_hash.length > 20)
})

test('signs in existing user matching verified Google email and issues httpOnly session cookie', async () => {
  setGoogleTokenVerifierForTesting(async () => ({
    sub: 'google-uid-new-1',
    email: 'ada.okafor@example.test',
    email_verified: true,
    name: 'Ada Okafor',
    firebase: { sign_in_provider: 'google.com' },
  }))

  const loginRes = await callGoogleAuth({ idToken: 'token-returning-user' })
  assert.equal(loginRes.statusCode, 200)
  assert.equal(loginRes.body.needsOnboarding, undefined)
  assert.equal(loginRes.body.user.username, 'ada_okafor')

  const sessionToken = cookieValue(loginRes.headers['Set-Cookie'], 'cw_session')
  assert.ok(sessionToken)
  assert.equal(verifySession(sessionToken)?.sub, loginRes.body.user.id)
})

test('verifies RS256 Firebase Google JWTs against public x509 certs without firebase-admin', async () => {
  setGoogleTokenVerifierForTesting(null)
  const cfg = JSON.parse(await readFile(new URL('../firebase-applet-config.json', import.meta.url), 'utf8'))
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const kid = `test-kid-${Date.now()}`
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://www.googleapis.com/robot/v1/metadata/x509/')) {
      return new Response(JSON.stringify({ [kid]: publicKey }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=60' },
      })
    }
    return origFetch(url, opts)
  }

  try {
    const now = Math.floor(Date.now() / 1000)
    const validJwt = jwt.sign(
      {
        auth_time: now - 5,
        email: 'rs256.creator@example.test',
        email_verified: true,
        name: 'RS256 Creator',
        firebase: { sign_in_provider: 'google.com' },
      },
      privateKey,
      {
        algorithm: 'RS256',
        keyid: kid,
        subject: 'firebase-rs256-uid',
        audience: cfg.projectId,
        issuer: `https://securetoken.google.com/${cfg.projectId}`,
        expiresIn: '1h',
      },
    )
    const okRes = await callGoogleAuth({ idToken: validJwt })
    assert.equal(okRes.statusCode, 200, JSON.stringify(okRes.body))
    assert.equal(okRes.body.needsOnboarding, true)
    assert.equal(okRes.body.profile.email, 'rs256.creator@example.test')

    const wrongAudJwt = jwt.sign(
      {
        auth_time: now - 5,
        email: 'rs256.creator@example.test',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      },
      privateKey,
      {
        algorithm: 'RS256',
        keyid: kid,
        subject: 'firebase-rs256-uid',
        audience: 'wrong-project-id',
        issuer: `https://securetoken.google.com/${cfg.projectId}`,
        expiresIn: '1h',
      },
    )
    const badAudRes = await callGoogleAuth({ idToken: wrongAudJwt })
    assert.equal(badAudRes.statusCode, 401)
  } finally {
    globalThis.fetch = origFetch
  }
})
