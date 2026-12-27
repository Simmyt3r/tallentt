// Path: api/_lib/googleAuth.js
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import jwt from 'jsonwebtoken'
import { query } from './db.js'
import { hashPassword, toPublicUser } from './auth.js'
import { sendOnboardingEmail } from './emailService.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME_RE = /^[A-Za-z0-9._-]{3,30}$/
const VALID_ROLES = ['talent', 'client', 'dual']
const RESERVED_USERNAMES = new Set(['admin', 'talent', 'test', 'chombutar', 'talentworld', 'tworld', 'support', 'root'])
const MAX_ID_TOKEN_LENGTH = 8192
const FIREBASE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
const CLOCK_SKEW_SECONDS = 30

let customVerifier = null
let cachedCerts = null
let certsExpiresAt = 0

export function setGoogleTokenVerifierForTesting(fn) {
  customVerifier = typeof fn === 'function' ? fn : null
}

function readConfiguredProjectId() {
  const fromEnv = String(process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim()
  if (fromEnv && fromEnv !== 'remixed-project-id') return fromEnv

  const candidatePaths = [
    new URL('../../firebase-applet-config.json', import.meta.url),
    resolve(process.cwd(), 'firebase-applet-config.json'),
  ]
  for (const configPath of candidatePaths) {
    try {
      const raw = readFileSync(configPath, 'utf8')
      const parsed = JSON.parse(raw)
      const projectId = String(parsed?.projectId || '').trim()
      if (projectId && projectId !== 'remixed-project-id') return projectId
    } catch {
      // Try next fallback path.
    }
  }
  return ''
}

async function fetchFirebasePublicCerts(forceRefresh = false) {
  if (!forceRefresh && cachedCerts && Date.now() < certsExpiresAt) {
    return cachedCerts
  }
  const response = await fetch(FIREBASE_CERTS_URL)
  if (!response.ok) {
    throw Object.assign(new Error('Could not reach Google token verification service. Please try again.'), { status: 503 })
  }
  const certs = await response.json()
  if (!certs || typeof certs !== 'object') {
    throw Object.assign(new Error('Invalid Google verification key response.'), { status: 503 })
  }
  const cacheControl = String(response.headers.get('cache-control') || '')
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i)
  const maxAgeMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 300_000
  cachedCerts = certs
  certsExpiresAt = Date.now() + maxAgeMs
  return certs
}

async function verifyIdTokenWithGoogleCerts(token) {
  const projectId = readConfiguredProjectId()
  if (!projectId) {
    throw Object.assign(new Error('Google sign-in is not configured on the server.'), { status: 503 })
  }

  const decodedComplete = jwt.decode(token, { complete: true })
  const header = decodedComplete?.header
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    throw Object.assign(new Error('Google sign-in session could not be verified. Please try again.'), { status: 401 })
  }

  let certs = await fetchFirebasePublicCerts(false)
  let publicCert = certs[header.kid]
  if (!publicCert) {
    certs = await fetchFirebasePublicCerts(true)
    publicCert = certs[header.kid]
  }
  if (!publicCert) {
    throw Object.assign(new Error('Google sign-in session could not be verified. Please try again.'), { status: 401 })
  }

  const decoded = jwt.verify(token, publicCert, {
    algorithms: ['RS256'],
    audience: projectId,
    issuer: `https://securetoken.google.com/${projectId}`,
    clockTolerance: CLOCK_SKEW_SECONDS,
  })

  const nowSeconds = Math.floor(Date.now() / 1000)
  if (
    !decoded ||
    typeof decoded !== 'object' ||
    typeof decoded.sub !== 'string' ||
    !decoded.sub ||
    decoded.sub.length > 128 ||
    typeof decoded.iat !== 'number' ||
    decoded.iat > nowSeconds + CLOCK_SKEW_SECONDS ||
    typeof decoded.auth_time !== 'number' ||
    decoded.auth_time > nowSeconds + CLOCK_SKEW_SECONDS
  ) {
    throw Object.assign(new Error('Google sign-in session could not be verified. Please try again.'), { status: 401 })
  }

  return decoded
}

async function verifyFirebaseGoogleToken(idToken) {
  if (typeof idToken !== 'string' || !idToken.trim() || idToken.length > MAX_ID_TOKEN_LENGTH) {
    throw Object.assign(new Error('A valid Google sign-in token is required.'), { status: 400 })
  }

  const cleanToken = idToken.trim()
  let decoded
  try {
    decoded = customVerifier
      ? await customVerifier(cleanToken)
      : await verifyIdTokenWithGoogleCerts(cleanToken)
  } catch (err) {
    if (err.status) throw err
    console.error('Google ID token verification failed:', err?.name || err?.code || err?.message || 'unknown_error')
    if (err?.name === 'TokenExpiredError' || err?.code === 'auth/id-token-expired') {
      throw Object.assign(new Error('Your Google sign-in session expired. Please click Continue with Google again.'), { status: 401 })
    }
    throw Object.assign(new Error('Google sign-in session could not be verified. Please try again.'), { status: 401 })
  }

  const email = String(decoded?.email || '').trim().toLowerCase()
  if (!email || !EMAIL_RE.test(email) || !decoded?.sub) {
    throw Object.assign(new Error('Google account email could not be verified.'), { status: 401 })
  }
  if (decoded.email_verified !== true) {
    throw Object.assign(new Error('Verify your Google email address before signing in.'), { status: 403 })
  }
  const provider = decoded?.firebase?.sign_in_provider
  if (provider && provider !== 'google.com') {
    throw Object.assign(new Error('Only Google authentication tokens are accepted on this endpoint.'), { status: 403 })
  }

  return {
    uid: String(decoded.sub),
    email,
    name: sanitizeName(decoded.name, email),
    picture: sanitizeHttpsUrl(decoded.picture),
  }
}

function sanitizeName(rawName, email) {
  const cleaned = String(rawName || '').replace(/\s+/g, ' ').trim()
  if (cleaned.length >= 2) return cleaned.slice(0, 120)
  const local = String(email || '').split('@')[0] || 'Creator'
  const fallback = local.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (fallback.length >= 2 ? fallback : 'ChombuTar User').slice(0, 120)
}

function sanitizeHttpsUrl(rawUrl) {
  const value = String(rawUrl || '').trim()
  if (!value || value.length > 500) return null
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

async function suggestAvailableUsername(name, email) {
  const emailLocal = String(email || '').split('@')[0] || ''
  const rawBase = (emailLocal || name || 'creator')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 22)
  const base = rawBase.length >= 3 ? rawBase : `user_${rawBase || 'ct'}`

  const candidates = [base]
  for (let i = 0; i < 6; i++) {
    const suffix = crypto.randomInt(100, 9999)
    candidates.push(`${base.slice(0, 24)}_${suffix}`)
  }

  for (const candidate of candidates) {
    if (!USERNAME_RE.test(candidate) || RESERVED_USERNAMES.has(candidate.toLowerCase())) continue
    const { rows } = await query(`SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`, [candidate])
    if (!rows.length) return candidate
  }
  return `user_${crypto.randomBytes(4).toString('hex')}`
}

const USER_SELECT_COLUMNS = `
  id, full_name, username, email, role, is_admin, country, lga,
  avatar_url, bio, (to_jsonb(users)->>'profile_statement') AS profile_statement, location, phone, nin_hash, nin_last4,
  (to_jsonb(users)->>'headline') AS headline,
  (to_jsonb(users)->'skills') AS skills,
  (to_jsonb(users)->'industry') AS industry,
  (to_jsonb(users)->>'company_suffix') AS company_suffix,
  (to_jsonb(users)->>'website') AS website,
  (to_jsonb(users)->'talent_card') AS talent_card,
  bank_name, account_number, account_name, paystack_recipient_code,
  (SELECT balance FROM wallets WHERE wallets.user_id = users.id) as wallet_balance
`

export async function authenticateWithGoogle(body = {}) {
  const claims = await verifyFirebaseGoogleToken(body.idToken)

  const existing = await query(
    `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
    [claims.email],
  )
  if (existing.rows[0]) {
    let row = existing.rows[0]
    if (!row.avatar_url && claims.picture) {
      const updated = await query(
        `UPDATE users SET avatar_url = COALESCE(avatar_url, $1) WHERE id = $2
         RETURNING ${USER_SELECT_COLUMNS}`,
        [claims.picture, row.id],
      )
      if (updated.rows[0]) row = updated.rows[0]
    }
    return { created: false, user: toPublicUser(row) }
  }

  const hasOnboardingSubmission = Boolean(body.username != null || body.role != null || body.agreed != null)
  if (!hasOnboardingSubmission) {
    const suggestedUsername = await suggestAvailableUsername(claims.name, claims.email)
    return {
      needsOnboarding: true,
      profile: {
        email: claims.email,
        fullName: claims.name,
        suggestedUsername,
        avatarUrl: claims.picture,
      },
    }
  }

  if (body.agreed !== true) {
    throw Object.assign(new Error('Review and agree to ChombuTar’s Terms of Service and Vendor Agreement.'), { status: 400 })
  }

  const fullName = String(body.fullName ?? claims.name ?? '').replace(/\s+/g, ' ').trim()
  if (fullName.length < 2 || fullName.length > 120) {
    throw Object.assign(new Error('Enter your full name (2–120 characters).'), { status: 400 })
  }

  const cleanUsername = String(body.username ?? '').trim().replace(/^@/, '')
  if (!USERNAME_RE.test(cleanUsername)) {
    throw Object.assign(new Error('Username must be 3-30 characters: letters, numbers, dots, dashes, underscores.'), { status: 400 })
  }
  if (RESERVED_USERNAMES.has(cleanUsername.toLowerCase())) {
    throw Object.assign(new Error('That username is reserved.'), { status: 409 })
  }

  if (!VALID_ROLES.includes(body.role)) {
    throw Object.assign(new Error('Choose a valid role.'), { status: 400 })
  }

  const safeCountry = typeof body.country === 'string' && body.country.trim() ? body.country.trim() : 'Nigeria'
  const safeLga = typeof body.lga === 'string' && body.lga.trim() ? body.lga.trim() : null
  if (safeCountry.length > 100 || (safeLga && safeLga.length > 120)) {
    throw Object.assign(new Error('Country or city/LGA is too long.'), { status: 400 })
  }

  // Generate an unguessable password hash so existing NOT NULL constraints and
  // password-login protections remain intact without storing a blank credential.
  const passwordHash = await hashPassword(crypto.randomBytes(32).toString('hex'))

  try {
    const inserted = await query(
      `INSERT INTO users (full_name, username, email, password_hash, role, country, lga, avatar_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING ${USER_SELECT_COLUMNS}`,
      [fullName, cleanUsername, claims.email, passwordHash, body.role, safeCountry, safeLga, claims.picture],
    )
    const createdUser = toPublicUser(inserted.rows[0])
    void sendOnboardingEmail({
      userId: createdUser.id,
      to: createdUser.email,
      fullName: createdUser.full_name,
      username: createdUser.username,
      role: createdUser.role,
    }).catch((err) => console.error('google onboarding email failed:', err?.message || err))
    return { created: true, user: createdUser }
  } catch (err) {
    if (err.code === '23505') {
      const field = err.constraint?.includes('username') ? 'Username' : 'Email'
      throw Object.assign(new Error(`${field} is already taken.`), { status: 409 })
    }
    throw err
  }
}
