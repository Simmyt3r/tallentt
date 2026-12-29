// Path: api/auth/index.js
// Consolidates what used to be six separate files — login.js, logout.js,
// me.js, register.js, username-check.js, profile.js — into one function.
// Vercel Hobby caps a deployment at 12 serverless functions; this project
// was already sitting at exactly 12 before Combutar Live added a 13th
// (api/live/index.js). Folding these six into one, same dispatch-by-action
// pattern as api/escrows/index.js and api/admin/index.js, drops the total
// back down with real headroom instead of just barely re-fitting.
import { normalizeTalentCard, validateTalentCardOwnership } from '../_lib/talentCard.js'
import { query, getClient } from '../_lib/db.js'
import {accountOrbit} from '../_lib/accountOrbit.js'
import {getWorkPass,workPassKey,submitWorkPassEvidence,reviewWorkPassEvidence,registerWorkPassRobot,getDealWorkPassEvidence} from '../_lib/workPass.js'
import {dispatchDailyFameDigests} from '../_lib/notificationDigest.js'
import {containsContactBypass} from '../_lib/showroomEligibility.js'
import {
  verifyPassword,
  hashPassword,
  signSession,
  setSessionCookie,
  clearSessionCookie,
  getSessionUser,
  hashNin,
  toPublicUser,
} from '../_lib/auth.js'
import { json, methodNotAllowed, readBody } from '../_lib/http.js'
import { authenticateWithGoogle } from '../_lib/googleAuth.js'
import { listBanks, resolveBankAccount, createTransferRecipient } from '../_lib/paystack.js'
import { requestPasswordReset, completePasswordReset } from '../_lib/passwordRecovery.js'
import { getNotificationCount, getNotificationUnreadByLane, getNotificationInbox, markAllNotificationsRead, markNotificationRead, deleteNotification, clearNotifications } from '../_lib/notifications.js'
import {
  getPushPreferences,
  getVapidPublicKey,
  isPushConfigured,
  removePushSubscription,
  savePushSubscription,
  updatePushPreferences,
} from '../_lib/pushNotifications.js'
import {
  getEmailPreferences,
  isSmtpConfigured,
  sendOnboardingEmail,
  updateEmailPreferences,
} from '../_lib/emailService.js'
import { createBusinessAccount, ensureBusinessSchema } from '../_lib/businessAccounts.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME_RE = /^[A-Za-z0-9._-]{3,30}$/
const VALID_ROLES = ['talent', 'client', 'dual']
// One shared list — used to be duplicated between register.js,
// username-check.js, and profile.js. Now there's only one copy to keep in sync.
const RESERVED_USERNAMES = new Set(['admin', 'talent', 'test', 'chombutar', 'talentworld', 'tworld', 'support', 'root'])
const MAX_BIO = 280

export default async function handler(req, res) {
  const url = new URL(req.url || '/api/auth', `http://${req.headers.host || 'localhost'}`)

  if (req.method === 'GET') {
    const action = url.searchParams.get('action') || 'me'
    if (action === 'daily-notification-digest') {
      // Vercel Cron adds the configured secret in this exact Bearer header.
      // Without the secret, this administrative endpoint never runs.
      if (!process.env.CRON_SECRET || req.headers.authorization!==`Bearer ${process.env.CRON_SECRET}`)
        return json(res,401,{error:'Unauthorized'})
      try {return json(res,200,await dispatchDailyFameDigests())}
      catch(error){console.error('notification digest failed:',error.code||error.message)
        return json(res,500,{error:'Daily digest dispatch failed.'})}
    }
    if (action === 'work_pass_deal_evidence') {
      const session=getSessionUser(req)
      if(!session?.sub)return json(res,401,{error:'Sign in to see deal evidence.'})
      try{return json(res,200,await getDealWorkPassEvidence(session.sub,url.searchParams.get('escrow_id')))}
      catch(err){return json(res,err.status||500,{error:err.status?err.message:'Could not load deal evidence.'})}
    }
    if (action === 'work_pass_key') {
      try{return json(res,200,await workPassKey())}catch(err){return json(res,503,{error:'Work Pass signing key unavailable.'})}
    }
    if (action === 'work_pass') {
      try {return json(res,200,await getWorkPass(url.searchParams.get('username'),getSessionUser(req)?.sub||null))}
      catch(err){if(!err.status)console.error('Work Pass read failed',err)
        return json(res,err.status||500,{error:err.status?err.message:'Could not load Work Pass.'})}
    }
    if (action === 'me') return handleMe(req, res)
    if (action==='presence'){
      const session=getSessionUser(req)
      if(!session?.sub)return json(res,401,{error:'Sign in to view presence.'})
      const {rows}=await query('SELECT is_visible FROM user_presence WHERE user_id=$1',[session.sub])
      return json(res,200,{visible:rows[0]?.is_visible!==false})
    }
    if (action === 'orbit') {
      const session=getSessionUser(req)
      if(!session?.sub)return json(res,401,{error:'Sign in to view Orbit Score.'})
      try{return json(res,200,await accountOrbit(session.sub))}
      catch(err){return json(res,err.status||500,{error:err.status?err.message:'Orbit is unavailable.'})}
    }
    if (action === 'username-check') return handleUsernameCheck(url, res)
    if (action === 'banks') return handleBanks(res)
    if (action === 'resolve-account') return handleResolveAccount(url, res)
    if (action === 'notifications') return handleNotifications(req, res, url)
    if (action === 'notification-count') return handleNotificationCount(req, res)
    if (action === 'push-config') return handlePushConfig(req, res)
    if (action === 'email-config') return handleEmailConfig(req, res)
    return json(res, 400, { error: 'Unknown action.' })
  }

  if (req.method === 'POST') {
    let body
    try {
      body = await readBody(req)
    } catch {
      return json(res, 400, { error: 'Invalid request body' })
    }
    if (body?.action === 'password_reset_request') {
      try { return json(res, 200, await requestPasswordReset(req, body.email)) }
      catch (err) { if (!err.status) console.error('Password recovery request failed:', err); return json(res, err.status || 500, { error: err.status ? err.message : 'Password recovery is temporarily unavailable.' }) }
    }
    if (body?.action === 'password_reset_complete') {
      try { return json(res, 200, await completePasswordReset(body.token, body.password)) }
      catch (err) { if (!err.status) console.error('Password recovery completion failed:', err); return json(res, err.status || 500, { error: err.status ? err.message : 'Unable to reset password.' }) }
    }
    if (['work_pass_submit_evidence','work_pass_review_evidence','work_pass_register_robot'].includes(body?.action)) {
      const session=getSessionUser(req)
      if(!session?.sub)return json(res,401,{error:'Sign in to manage Work Passes.'})
      try {
        const result=body.action==='work_pass_submit_evidence'
          ? await submitWorkPassEvidence(session.sub,body)
          : body.action==='work_pass_review_evidence'
            ? await reviewWorkPassEvidence(session.sub,body)
            : await registerWorkPassRobot(session.sub,body)
        return json(res,200,result)
      }catch(err){
        if(!err.status)console.error('Work Pass update failed',err)
        return json(res,err.status||500,{error:err.status?err.message:'Work Pass update failed.'})
      }
    }
    if (body?.action === 'login') return handleLogin(body, res)
    if (body?.action === 'register') return handleRegister(body, res)
    if (body?.action === 'google_auth') return handleGoogleAuth(body, res)
    if (body?.action === 'logout') return handleLogout(res)
    if (body?.action==='presence_heartbeat'||body?.action==='presence_visibility'){
      const session=getSessionUser(req)
      if(!session?.sub)return json(res,401,{error:'Sign in to update presence.'})
      const exists=await query("SELECT to_regclass('user_presence') AS present")
      if(!exists.rows[0]?.present)return json(res,503,{error:'Apply the online presence migration first.'})
      if(body.action==='presence_visibility'){
        if(typeof body.visible!=='boolean')return json(res,400,{error:'Visibility must be true or false.'})
        await query(`INSERT INTO user_presence(user_id,is_visible,last_seen)
          VALUES($1,$2,NOW()) ON CONFLICT(user_id) DO UPDATE
          SET is_visible=EXCLUDED.is_visible,last_seen=NOW()`,[session.sub,body.visible])
        return json(res,200,{visible:body.visible})
      }
      await query(`INSERT INTO user_presence(user_id,last_seen)
        VALUES($1,NOW()) ON CONFLICT(user_id) DO UPDATE SET last_seen=NOW()`,[session.sub])
      return json(res,200,{ok:true})
    }
    if (body?.action === 'push_subscribe') return handlePushSubscribe(req, res, body)
    if (body?.action === 'push_unsubscribe') return handlePushUnsubscribe(req, res, body)
    return json(res, 400, { error: 'Unknown action.' })
  }

  if (req.method === 'PUT') return handleProfileUpdate(req, res)

  return methodNotAllowed(res, ['GET', 'POST', 'PUT'])
}

// ---------------------------------------------------------------------------
// GET ?action=me
// ---------------------------------------------------------------------------
async function handleMe(req, res) {
  const session = getSessionUser(req)
  if (!session) return json(res, 401, { error: 'Not signed in' })

  try {
    const result = await query(
      `SELECT id, full_name, username, email, role, is_admin, country, lga,
              avatar_url, bio, (to_jsonb(users)->>'profile_statement') AS profile_statement, location, phone, nin_hash, nin_last4,
              headline, skills, industry, company_suffix, website, (to_jsonb(users)->'talent_card') AS talent_card,
              COALESCE(to_jsonb(users)->>'account_kind', 'individual') AS account_kind,
              bank_name, account_number, account_name, paystack_recipient_code,
              (SELECT balance FROM wallets WHERE wallets.user_id = users.id) as wallet_balance
       FROM users WHERE id = $1`,
      [session.sub],
    )
    const row = result.rows[0]
    if (!row) return json(res, 401, { error: 'Not signed in' })
    let businessCount = 0
    try {
      const bRes = await query(
        `SELECT COUNT(*)::int AS c FROM business_members WHERE user_id = $1 AND status = 'active'`,
        [session.sub],
      )
      businessCount = Number(bRes.rows[0]?.c || 0)
    } catch {
      businessCount = 0
    }
    return json(res, 200, {
      user: {
        ...toPublicUser(row),
        account_kind: row.account_kind || 'individual',
        business_count: businessCount,
      },
    })
  } catch (err) {
    console.error('me error:', err)
    return json(res, 500, { error: 'Something went wrong.' })
  }
}

// ---------------------------------------------------------------------------
// GET ?action=username-check&u=...
// ---------------------------------------------------------------------------
async function handleUsernameCheck(url, res) {
  try {
    const raw = (url.searchParams.get('u') || '').trim().replace(/^@/, '')
    if (!raw) return json(res, 400, { status: 'invalid', message: 'Username required' })

    if (!USERNAME_RE.test(raw)) {
      return json(res, 200, { status: 'invalid', message: '3–30 chars: letters, numbers, . _ -' })
    }
    if (RESERVED_USERNAMES.has(raw.toLowerCase())) {
      return json(res, 200, { status: 'taken', message: 'Reserved username' })
    }

    const { rows } = await query(`SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`, [raw])
    if (rows.length) return json(res, 200, { status: 'taken', message: 'Taken' })
    return json(res, 200, { status: 'available', message: 'Available' })
  } catch (err) {
    console.error(err)
    return json(res, 500, { status: 'error', message: 'Check failed' })
  }
}

// ---------------------------------------------------------------------------
// POST { action: 'login', email, password }
// ---------------------------------------------------------------------------
async function handleLogin(body, res) {
  const { email, password } = body ?? {}
  if (!email || !password) return json(res, 400, { error: 'Enter your email and password.' })

  // Same generic error for "no such user" and "wrong password" so we don't
  // leak which emails have accounts.
  const invalidCreds = () =>
    json(res, 401, {
      error: 'We could not find an account with those details. Create an account to get started.',
    })

  try {
    const result = await query(
      `SELECT id, full_name, username, email, password_hash, role, is_admin, country, lga,
              avatar_url, bio, (to_jsonb(users)->>'profile_statement') AS profile_statement, location, phone, nin_hash, nin_last4,
              headline, skills, industry, company_suffix, website, (to_jsonb(users)->'talent_card') AS talent_card,
              bank_name, account_number, account_name, paystack_recipient_code,
              (SELECT balance FROM wallets WHERE wallets.user_id = users.id) as wallet_balance
       FROM users WHERE email = $1`,
      [String(email).trim().toLowerCase()],
    )
    const row = result.rows[0]
    if (!row) return invalidCreds()

    const ok = await verifyPassword(password, row.password_hash)
    if (!ok) return invalidCreds()

    const user = toPublicUser(row)
    const token = signSession({ sub: user.id })
    setSessionCookie(res, token)
    return json(res, 200, { user })
  } catch (err) {
    console.error('login error:', err)
    return json(res, 500, { error: 'Something went wrong signing you in. Try again.' })
  }
}

// ---------------------------------------------------------------------------
// POST { action: 'google_auth', idToken, ...onboarding }
// ---------------------------------------------------------------------------
async function handleGoogleAuth(body, res) {
  try {
    const result = await authenticateWithGoogle(body)
    if (result.needsOnboarding) {
      return json(res, 200, result)
    }
    const token = signSession({ sub: result.user.id })
    setSessionCookie(res, token)
    return json(res, result.created ? 201 : 200, { user: result.user })
  } catch (err) {
    if (!err.status) console.error('google auth error:', err)
    return json(res, err.status || 500, {
      error: err.status ? err.message : 'Something went wrong signing you in with Google. Try again.',
    })
  }
}

// ---------------------------------------------------------------------------
// POST { action: 'logout' }
// ---------------------------------------------------------------------------
async function handleLogout(res) {
  clearSessionCookie(res)
  return json(res, 200, { ok: true })
}

// ---------------------------------------------------------------------------
// POST { action: 'register', fullName, username, email, password, country, lga, role }
// ---------------------------------------------------------------------------
async function handleRegister(body, res) {
  const { fullName, username, email, password, country, lga, role, accountType, businessName, businessCategory } = body ?? {}
  const isBusinessSignup = accountType === 'business'
  const effectiveRole = isBusinessSignup && !VALID_ROLES.includes(role) ? 'client' : role

  if (!fullName || typeof fullName !== 'string' || fullName.trim().length < 2) {
    return json(res, 400, { error: 'Enter your full name.' })
  }
  if (isBusinessSignup && (!businessName || typeof businessName !== 'string' || businessName.trim().length < 2)) {
    return json(res, 400, { error: 'Enter your business or organisation name.' })
  }
  const cleanUsername = String(username ?? '').trim().replace(/^@/, '')
  if (!USERNAME_RE.test(cleanUsername)) {
    return json(res, 400, { error: 'Username must be 3-30 characters: letters, numbers, dots, dashes, underscores.' })
  }
  if (!email || !EMAIL_RE.test(String(email).trim())) {
    return json(res, 400, { error: 'Enter a valid email address.' })
  }
  if (!password || String(password).length < 8) {
    return json(res, 400, { error: 'Password must be at least 8 characters.' })
  }
  if (!VALID_ROLES.includes(effectiveRole)) {
    return json(res, 400, { error: 'Choose a valid role.' })
  }
  // A city/LGA is not a talent category. Registration must never put an
  // occupational category into the geographic location column. Location is
  // intentionally optional until the subscriber explicitly supplies one.
  const safeCountry = typeof country === 'string' && country.trim() ? country.trim() : 'Nigeria'
  const safeLga = typeof lga === 'string' && lga.trim() ? lga.trim() : null
  if (safeCountry.length > 100 || (safeLga && safeLga.length > 120)) {
    return json(res, 400, { error: 'Country or city/LGA is too long.' })
  }

  try {
    const passwordHash = await hashPassword(password)
    const result = await query(
      `INSERT INTO users (full_name, username, email, password_hash, role, country, lga)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, full_name, username, email, role, is_admin, country, lga`,
      [fullName.trim(), cleanUsername, String(email).trim().toLowerCase(), passwordHash, effectiveRole, safeCountry, safeLga],
    )

    const user = toPublicUser(result.rows[0])
    let createdBusiness = null
    if (isBusinessSignup) {
      await ensureBusinessSchema()
      // Tag account_kind='business_only' so dedicated business accounts do not appear
      // as ordinary talent cards in the Home Subscriber Discovery Gallery.
      await query(
        `UPDATE users SET account_kind = 'business_only' WHERE id = $1`,
        [user.id],
      ).catch(() => {})
      createdBusiness = await createBusinessAccount(user.id, {
        business_name: businessName.trim(),
        category: typeof businessCategory === 'string' && businessCategory.trim() ? businessCategory.trim() : 'General Business',
        contact_email: user.email,
        country: safeCountry,
        location: safeLga || '',
      })
    }

    const token = signSession({ sub: user.id })
    setSessionCookie(res, token)
    void sendOnboardingEmail({
      userId: user.id,
      to: user.email,
      fullName: user.full_name,
      username: user.username,
      role: user.role,
    }).catch((err) => console.error('onboarding email failed:', err?.message || err))
    return json(res, 201, {
      user: {
        ...user,
        account_kind: isBusinessSignup ? 'business_only' : 'individual',
        business_count: createdBusiness ? 1 : 0,
      },
      business: createdBusiness,
    })
  } catch (err) {
    if (err.code === '23505') {
      const field = err.constraint?.includes('username') ? 'Username' : 'Email'
      return json(res, 409, { error: `${field} is already taken.` })
    }
    console.error('register error:', err)
    return json(res, 500, { error: 'Something went wrong creating your account. Try again.' })
  }
}

// ---------------------------------------------------------------------------
// GET ?action=banks / ?action=resolve-account / ?action=notifications
// (unchanged from what api/auth/profile.js already folded these into)
// ---------------------------------------------------------------------------
async function handleBanks(res) {
  try {
    const banks = await listBanks()
    return json(res, 200, { banks: banks.map((b) => ({ name: b.name, code: b.code })) })
  } catch (err) {
    return json(res, 502, { error: err.message })
  }
}

async function handleResolveAccount(url, res) {
  const accountNumber = url.searchParams.get('account_number')
  const bankCode = url.searchParams.get('bank_code')
  if (!accountNumber || !bankCode) return json(res, 400, { error: 'account_number and bank_code are required.' })
  try {
    const account = await resolveBankAccount(accountNumber, bankCode)
    return json(res, 200, { accountName: account.account_name })
  } catch (err) {
    return json(res, 400, { error: err.message })
  }
}

async function handleNotifications(req, res, url) {
  const session = getSessionUser(req)
  if (!session?.sub) return json(res, 401, { error: 'Not signed in' })
  try {
    return json(res, 200, await getNotificationInbox(session.sub, url.searchParams.get('before'), url.searchParams.get('search'), url.searchParams.get('lane') || 'all'))
  } catch (err) {
    console.error('notification inbox error:', err)
    return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to load notifications.' })
  }
}

async function handleNotificationCount(req, res) {
  const session = getSessionUser(req)
  if (!session?.sub) return json(res, 401, { error: 'Not signed in' })
  try {
    const [unreadCount,unreadByLane] = await Promise.all([getNotificationCount(session.sub),getNotificationUnreadByLane(session.sub)])
    return json(res, 200, { unreadCount, unreadByLane })
  } catch (err) {
    console.error('notification count error:', err)
    return json(res, 500, { error: 'Failed to load notification count.' })
  }
}


async function handlePushConfig(req, res) {
  const session = getSessionUser(req)
  if (!session?.sub) return json(res, 401, { error: 'Not signed in' })
  try {
    return json(res, 200, {
      configured: await isPushConfigured(),
      publicKey: await getVapidPublicKey(),
      preferences: await getPushPreferences(session.sub),
    })
  } catch (err) {
    console.error('push config error:', err)
    return json(res, 500, { error: 'Failed to load push notification settings.' })
  }
}

async function handleEmailConfig(req, res) {
  const session = getSessionUser(req)
  if (!session?.sub) return json(res, 401, { error: 'Not signed in' })
  try {
    const [{ rows }, preferences] = await Promise.all([
      query('SELECT email FROM users WHERE id = $1 LIMIT 1', [session.sub]),
      getEmailPreferences(session.sub),
    ])
    return json(res, 200, {
      configured: isSmtpConfigured(),
      email: rows[0]?.email || null,
      preferences,
    })
  } catch (err) {
    console.error('email config error:', err)
    return json(res, 500, { error: 'Failed to load email notification settings.' })
  }
}

async function handlePushSubscribe(req, res, body) {
  const session = getSessionUser(req)
  if (!session?.sub) return json(res, 401, { error: 'Not signed in' })
  if (!(await isPushConfigured())) return json(res, 503, { error: 'Push notifications are not configured yet. Ask an admin to generate VAPID keys in Admin → Push Setup.' })
  try {
    await savePushSubscription(session.sub, body?.subscription, req.headers['user-agent'])
    return json(res, 200, { ok: true, preferences: await getPushPreferences(session.sub) })
  } catch (err) {
    console.error('push subscription error:', err)
    return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to save this push subscription.' })
  }
}

async function handlePushUnsubscribe(req, res, body) {
  const session = getSessionUser(req)
  if (!session?.sub) return json(res, 401, { error: 'Not signed in' })
  try {
    return json(res, 200, await removePushSubscription(session.sub, body?.endpoint))
  } catch (err) {
    console.error('push unsubscribe error:', err)
    return json(res, 500, { error: 'Failed to remove this push subscription.' })
  }
}

// ---------------------------------------------------------------------------
// PUT — profile update, plus the two notification-mutation sub-actions
// api/auth/profile.js already folded in here.
// ---------------------------------------------------------------------------
async function handleProfileUpdate(req, res) {
  const session = getSessionUser(req)
  if (!session?.sub) return json(res, 401, { error: 'Not signed in' })

  let body
  try {
    body = await readBody(req)
  } catch {
    return json(res, 400, { error: 'Invalid request body' })
  }

  if (body?.action === 'mark_notification_read') {
    const notificationId = String(body.notificationId || '').trim()
    if (!notificationId) return json(res, 400, { error: 'notificationId is required.' })
    try {
      const notification = await markNotificationRead(session.sub, notificationId)
      if (!notification) return json(res, 404, { error: 'Notification not found.' })
      return json(res, 200, { notification, unreadCount: await getNotificationCount(session.sub) })
    } catch (err) {
      console.error('notification read update error:', err)
      return json(res, 500, { error: 'Failed to update notification.' })
    }
  }

  if (body?.action === 'delete_notification' || body?.action === 'clear_notifications') {
    try {
      if (body.action === 'delete_notification') {
        const deleted = await deleteNotification(session.sub, body.notificationId)
        return json(res, 200, { deleted, unreadCount: await getNotificationCount(session.sub) })
      }
      const deleted = await clearNotifications(session.sub)
      return json(res, 200, { deleted, unreadCount: 0 })
    } catch (err) {
      if (!err.status) console.error('notification deletion error:', err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Could not delete notifications.' })
    }
  }

  if (body?.action === 'mark_all_notifications_read') {
    try {
      const updated = await markAllNotificationsRead(session.sub)
      return json(res, 200, { updated, unreadCount: 0 })
    } catch (err) {
      console.error('notification bulk read update error:', err)
      return json(res, 500, { error: 'Failed to update notifications.' })
    }
  }


  if (body?.action === 'update_push_preferences') {
    try {
      const preferences = await updatePushPreferences(session.sub, body.preferences || {})
      return json(res, 200, { preferences })
    } catch (err) {
      console.error('push preference update error:', err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to update push preferences.' })
    }
  }

  if (body?.action === 'update_email_preferences') {
    try {
      const preferences = await updateEmailPreferences(session.sub, body.preferences || {})
      return json(res, 200, { preferences })
    } catch (err) {
      console.error('email preference update error:', err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to update email preferences.' })
    }
  }

  const {
    fullName,
    username,
    bio,
    profileStatement,
    location,
    phone,
    country,
    lga,
    avatarUrl,
    nin,
    bankCode,
    bankName,
    accountNumber,
    headline,
    skills,
    industry,
    companySuffix,
    website,
  } = body ?? {}

  // Payout details are optional per-request, same pattern as NIN below —
  // only touched when the talent actually submits bank info. The account
  // holder name is always re-resolved from Paystack here rather than
  // trusted from the client, since it's what a payout will actually go to.
  let cleanBankCode = null
  let cleanBankName = null
  let cleanAccountNumber = null
  let cleanAccountName = null
  let recipientCode = null
  if (bankCode != null && accountNumber != null) {
    cleanAccountNumber = String(accountNumber).trim()
    if (!/^\d{10}$/.test(cleanAccountNumber)) {
      return json(res, 400, { error: 'Account number must be exactly 10 digits.' })
    }
    cleanBankCode = String(bankCode).trim()
    cleanBankName = bankName ? String(bankName).trim() : null

    try {
      const resolved = await resolveBankAccount(cleanAccountNumber, cleanBankCode)
      cleanAccountName = resolved.account_name
      const recipient = await createTransferRecipient({
        name: cleanAccountName,
        accountNumber: cleanAccountNumber,
        bankCode: cleanBankCode,
      })
      recipientCode = recipient.recipient_code
    } catch (err) {
      return json(res, 400, { error: err.message })
    }
  }

  if (fullName != null && (typeof fullName !== 'string' || fullName.trim().length < 2)) {
    return json(res, 400, { error: 'Full name must be at least 2 characters.' })
  }

  let cleanUsername = null
  if (username != null) {
    cleanUsername = String(username).trim().replace(/^@/, '')
    if (!USERNAME_RE.test(cleanUsername)) {
      return json(res, 400, { error: 'Username must be 3-30 characters: letters, numbers, dots, dashes, underscores.' })
    }
    if (RESERVED_USERNAMES.has(cleanUsername.toLowerCase())) {
      return json(res, 400, { error: 'That username is reserved.' })
    }
  }

  if (profileStatement != null && (typeof profileStatement !== 'string' || profileStatement.length > 2000)) {
    return json(res,400,{error:'Profile statement must be 2,000 characters or fewer.'})
  }
  if (profileStatement && containsContactBypass(profileStatement)) {
    return json(res,422,{error:'Remove phone numbers, direct messaging handles, email addresses and links from the public statement. Share contact details only through a secured deal.'})
  }
  if (bio != null && String(bio).length > MAX_BIO) {
    return json(res, 400, { error: `Bio must be ${MAX_BIO} characters or fewer.` })
  }
  if (avatarUrl != null && typeof avatarUrl !== 'string') {
    return json(res, 400, { error: 'Invalid avatar.' })
  }

  // Profile UX fields — headline/website are simple optional text;
  // skills/industry are arrays of short chip strings. All optional, all
  // validated the same way regardless of account role (the frontend
  // decides which of skills/industry to show/edit for a given role;
  // the API itself doesn't need to enforce that split).
  let cleanHeadline = null
  if (headline != null) {
    cleanHeadline = String(headline).trim()
    if (cleanHeadline.length > 80) {
      return json(res, 400, { error: 'Headline must be 80 characters or fewer.' })
    }
  }
  if (website != null && String(website).trim() !== '') {
    const w = String(website).trim()
    if (w.length > 300 || !/^https?:\/\/.+\..+/i.test(w)) {
      return json(res, 400, { error: 'Enter a valid link starting with http:// or https://' })
    }
  }
  const cleanWebsite = website != null ? String(website).trim() : null
  const ALLOWED_SUFFIXES = new Set(['Ltd.', 'Limited', 'Inc.', 'LLC', 'PLC', 'LLP', 'Corp.'])
  let cleanCompanySuffix = null
  if (companySuffix != null) {
    cleanCompanySuffix = String(companySuffix).trim()
    if (cleanCompanySuffix && !ALLOWED_SUFFIXES.has(cleanCompanySuffix)) {
      return json(res, 400, { error: 'Choose a valid business suffix.' })
    }
  }
  function cleanChipList(list, label) {
    if (list == null) return undefined // not submitted — leave column untouched
    if (!Array.isArray(list)) {
      const err = new Error(`${label} must be a list.`)
      err.status = 400
      throw err
    }
    const cleaned = list
      .map((s) => String(s ?? '').trim())
      .filter(Boolean)
      .slice(0, 20)
    if (cleaned.some((s) => s.length > 40)) {
      const err = new Error(`Each ${label.toLowerCase()} entry must be 40 characters or fewer.`)
      err.status = 400
      throw err
    }
    return cleaned
  }
  let cleanSkills
  let cleanIndustry
  try {
    cleanSkills = cleanChipList(skills, 'Skills')
    cleanIndustry = cleanChipList(industry, 'Industry')
  } catch (err) {
    return json(res, err.status || 400, { error: err.message })
  }

  // NIN is optional per-request — only touched when the user actually
  // types a new one. The raw value is hashed here and never persisted or
  // logged in plaintext.
  let ninHash = null
  let ninLast4 = null
  if (nin != null && String(nin).trim() !== '') {
    try {
      const result = hashNin(nin)
      ninHash = result.hash
      ninLast4 = result.last4
    } catch (err) {
      return json(res, err.status || 400, { error: err.message })
    }
  }

  // Username lives on the user row, but hats keep a denormalized copy for
  // fast listing queries (see api/hats/index.js). When the username
  // changes, both need to move together, so this runs as a transaction —
  // a client is checked out just for this request rather than using the
  // shared single-connection pool.
  const client = await getClient()
  try {
    await client.query('BEGIN')

    const talentCard = body.talentCard === undefined ? null : normalizeTalentCard(body.talentCard)
    if (talentCard) await validateTalentCardOwnership(client, session.sub, talentCard)

    const result = await client.query(
      `UPDATE users SET
         full_name  = COALESCE($1, full_name),
         username   = COALESCE($2, username),
         bio        = COALESCE($3, bio),
         location   = COALESCE($4, location),
         phone      = COALESCE($5, phone),
         country    = COALESCE($6, country),
         lga        = COALESCE($7, lga),
         avatar_url = COALESCE($8, avatar_url),
         nin_hash   = COALESCE($9, nin_hash),
         nin_last4  = COALESCE($10, nin_last4),
         bank_code  = COALESCE($11, bank_code),
         bank_name  = COALESCE($12, bank_name),
         account_number = COALESCE($13, account_number),
         account_name   = COALESCE($14, account_name),
         paystack_recipient_code = COALESCE($15, paystack_recipient_code),
         headline       = COALESCE($16, headline),
         skills         = COALESCE($17, skills),
         industry       = COALESCE($18, industry),
         -- $19 NULL = field omitted, keep as-is; '' = explicit clear (the
         -- company_suffix CHECK constraint only allows NULL or one of the
         -- fixed suffixes, so a plain COALESCE — which would store '' —
         -- can't be used the way the text fields above are).
         company_suffix = CASE WHEN $19::text IS NULL THEN company_suffix
                                WHEN $19 = '' THEN NULL
                                ELSE $19 END,
         website        = COALESCE($20, website),
         profile_statement = COALESCE($22, profile_statement),
         talent_card = COALESCE($23::jsonb, talent_card)
       WHERE id = $21
       RETURNING id, full_name, username, email, role, is_admin, country, lga,
                 avatar_url, bio, (to_jsonb(users)->>'profile_statement') AS profile_statement, location, phone, nin_hash, nin_last4,
                 headline, skills, industry, company_suffix, website, (to_jsonb(users)->'talent_card') AS talent_card,
                 bank_name, account_number, account_name, paystack_recipient_code,
                 (SELECT balance FROM wallets WHERE wallets.user_id = users.id) as wallet_balance`,
      [
        fullName?.trim() ?? null,
        cleanUsername,
        bio ?? null,
        location ?? null,
        phone ?? null,
        country ?? null,
        lga ?? null,
        avatarUrl ?? null,
        ninHash,
        ninLast4,
        cleanBankCode,
        cleanBankName,
        cleanAccountNumber,
        cleanAccountName,
        recipientCode,
        cleanHeadline,
        cleanSkills ?? null,
        cleanIndustry ?? null,
        // NULL = field omitted (CASE above keeps the existing value); '' =
        // explicit clear; anything else = the new suffix.
        companySuffix != null ? cleanCompanySuffix : null,
        cleanWebsite,
        session.sub,
        profileStatement != null ? profileStatement.trim() : null,
        talentCard ? JSON.stringify(talentCard) : null,
      ],
    )
    const row = result.rows[0]
    if (!row) {
      await client.query('ROLLBACK')
      return json(res, 404, { error: 'User not found' })
    }

    if (cleanUsername) {
      await client.query(`UPDATE hats SET username = $1 WHERE user_id = $2`, [cleanUsername, session.sub])
    }

    await client.query('COMMIT')
    return json(res, 200, { user: toPublicUser(row) })
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err.code === '23505' && err.constraint?.includes('nin')) {
      return json(res, 409, { error: 'This NIN is already linked to another account.' })
    }
    if (err.code === '23505' && err.constraint?.includes('username')) {
      return json(res, 409, { error: 'That username is already taken.' })
    }
    if (err.status === 400) return json(res, 400, { error: err.message })
    console.error('profile update error:', err)
    return json(res, 500, { error: 'Something went wrong updating your profile.' })
  } finally {
    client.release()
  }
}
