import { createHash } from 'node:crypto'
import nodemailer from 'nodemailer'
import { query } from './db.js'
import { notificationLane, isNoisyNotification } from './notificationPriority.js'

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const REQUIRED_EMAIL_CATEGORIES = new Set(['payments'])
const VALID_AUDIENCES = new Set(['admins_only', 'all_opted_in', 'talents', 'clients'])

let emailStoragePromise = null
let cachedTransporter = null
let cachedSignature = ''

function cleanHeader(value, max = 180) {
  return String(value ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function cleanText(value, max = 2000) {
  return String(value ?? '')
    .replace(/\0/g, '')
    .trim()
    .slice(0, max)
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function isValidEmail(value) {
  const email = String(value || '').trim().toLowerCase()
  if (!email || email.length > 254) return false
  if ([...email].some((ch) => ch.charCodeAt(0) <= 32)) return false
  return EMAIL_RE.test(email)
}

function maskEmail(email) {
  const normalized = String(email || '').trim().toLowerCase()
  const at = normalized.indexOf('@')
  if (at <= 0) return ''
  const local = normalized.slice(0, at)
  const domain = normalized.slice(at + 1)
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2)
  return `${visible}${'*'.repeat(Math.min(Math.max(local.length - visible.length, 2), 6))}@${domain}`
}

function resolveAppOrigin() {
  const raw = String(process.env.APP_PUBLIC_URL || process.env.VITE_APP_URL || '').trim()
  if (!raw || /your-app\.vercel\.app/i.test(raw)) return ''
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.origin
  } catch {
    // Invalid URL ignored.
  }
  return ''
}

function safeActionUrl(linkUrl) {
  const raw = String(linkUrl || '').trim()
  const origin = resolveAppOrigin()
  if (!raw) return origin ? `${origin}/notifications` : ''
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    return origin ? `${origin}${raw}` : ''
  }
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString()
    }
  } catch {
    // Reject malformed or dangerous schemes.
  }
  return origin ? `${origin}/notifications` : ''
}

function safeRelativeLink(linkUrl) {
  const raw = String(linkUrl || '').trim()
  if (!raw) return '/notifications'
  if (raw.startsWith('/') && !raw.startsWith('//') && raw.length <= 300) return raw
  return '/notifications'
}

function smtpSettings() {
  const user = cleanHeader(process.env.SMTP_USER, 254)
  // Gmail App Passwords are often copied as "xxxx xxxx xxxx xxxx" — remove whitespace.
  const pass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '').trim()
  const host = cleanHeader(process.env.SMTP_HOST || (user ? 'smtp.gmail.com' : ''), 255)
  const rawPort = Number(process.env.SMTP_PORT || 465)
  const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 465
  const rawSecure = String(process.env.SMTP_SECURE || '').trim().toLowerCase()
  const secure = rawSecure === 'true' ? true : rawSecure === 'false' ? false : port === 465
  const from = cleanHeader(process.env.SMTP_FROM || (user ? `ChombuTar <${user}>` : ''), 254)

  const missingVars = []
  if (!host) missingVars.push('SMTP_HOST')
  if (!user) missingVars.push('SMTP_USER')
  if (!pass) missingVars.push('SMTP_PASS')

  return {
    configured: Boolean(host && user && pass),
    host,
    port,
    secure,
    user,
    pass,
    from,
    provider: /gmail\.com$/i.test(host) ? 'Gmail SMTP' : 'SMTP',
    missingVars,
  }
}

export function isSmtpConfigured() {
  return smtpSettings().configured
}

export function getEmailConfigStatus() {
  const cfg = smtpSettings()
  return {
    configured: cfg.configured,
    provider: cfg.provider,
    host: cfg.host || 'smtp.gmail.com',
    port: cfg.port,
    secure: cfg.secure,
    from: cfg.from || null,
    userMasked: cfg.user ? maskEmail(cfg.user) : null,
    appUrlConfigured: Boolean(resolveAppOrigin()),
    missingVars: cfg.missingVars,
  }
}

function getTransporter() {
  const cfg = smtpSettings()
  if (!cfg.configured) return null
  const passDigest = createHash('sha256').update(cfg.pass).digest('hex').slice(0, 16)
  const sig = `${cfg.host}|${cfg.port}|${cfg.secure}|${cfg.user}|${passDigest}`
  if (cachedTransporter && cachedSignature === sig) return cachedTransporter

  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    requireTLS: !cfg.secure,
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  })
  cachedSignature = sig
  return cachedTransporter
}

export function resetEmailTransporterCache() {
  cachedTransporter = null
  cachedSignature = ''
}

function sanitizeSmtpError(err) {
  const raw = String(err?.message || err || 'SMTP delivery failed')
  // Strip anything resembling credentials or secrets.
  return cleanHeader(
    raw
      .replace(/pass(word)?\s*[:=]\s*\S+/gi, 'password=[redacted]')
      .replace(/auth\s+\S+/gi, 'auth [redacted]'),
    220,
  ) || 'SMTP delivery failed'
}

export async function ensureEmailStorage() {
  if (emailStoragePromise) return emailStoragePromise
  emailStoragePromise = (async () => {
    await query(`
      CREATE TABLE IF NOT EXISTS email_notification_preferences (
        user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        enabled BOOLEAN NOT NULL DEFAULT true,
        deals BOOLEAN NOT NULL DEFAULT true,
        payments BOOLEAN NOT NULL DEFAULT true,
        messages BOOLEAN NOT NULL DEFAULT true,
        associates BOOLEAN NOT NULL DEFAULT true,
        updates BOOLEAN NOT NULL DEFAULT true,
        digest_mode TEXT NOT NULL DEFAULT 'daily' CHECK (digest_mode IN ('daily', 'off')),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await query(`
      CREATE TABLE IF NOT EXISTS email_delivery_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID REFERENCES users(id) ON DELETE SET NULL,
        notification_id UUID,
        category TEXT NOT NULL DEFAULT 'system',
        recipient_email TEXT NOT NULL,
        subject TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
        provider_message_id TEXT,
        error_message TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_email_delivery_notification_unique
      ON email_delivery_logs (notification_id)
      WHERE notification_id IS NOT NULL AND status = 'sent'
    `)
    await query(`
      CREATE INDEX IF NOT EXISTS idx_email_delivery_created_at
      ON email_delivery_logs (created_at DESC)
    `)
    await query(`
      CREATE TABLE IF NOT EXISTS email_daily_digests (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        digest_day DATE NOT NULL,
        status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
        sent_at TIMESTAMPTZ,
        PRIMARY KEY (user_id, digest_day)
      )
    `)
    await query(`
      CREATE TABLE IF NOT EXISTS email_broadcasts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
        subject TEXT NOT NULL,
        headline TEXT NOT NULL,
        body TEXT NOT NULL,
        link_url TEXT,
        audience TEXT NOT NULL,
        recipients_count INT NOT NULL DEFAULT 0,
        sent_count INT NOT NULL DEFAULT 0,
        failed_count INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
  })().catch((err) => {
    emailStoragePromise = null
    throw err
  })
  return emailStoragePromise
}

export function defaultEmailPreferences() {
  return {
    enabled: true,
    deals: true,
    payments: true,
    messages: true,
    associates: true,
    updates: true,
    digest_mode: 'daily',
  }
}

export async function getEmailPreferences(userId) {
  await ensureEmailStorage()
  const { rows } = await query(
    `SELECT enabled, deals, payments, messages, associates, updates, digest_mode
     FROM email_notification_preferences
     WHERE user_id = $1`,
    [userId],
  )
  if (!rows[0]) return defaultEmailPreferences()
  return {
    enabled: rows[0].enabled !== false,
    deals: rows[0].deals !== false,
    payments: true, // Escrow and payment notices stay protected
    messages: rows[0].messages !== false,
    associates: rows[0].associates !== false,
    updates: rows[0].updates !== false,
    digest_mode: rows[0].digest_mode === 'off' ? 'off' : 'daily',
  }
}

export async function updateEmailPreferences(userId, next = {}) {
  await ensureEmailStorage()
  const current = await getEmailPreferences(userId)
  const merged = {
    enabled: typeof next.enabled === 'boolean' ? next.enabled : current.enabled,
    deals: typeof next.deals === 'boolean' ? next.deals : current.deals,
    payments: true,
    messages: typeof next.messages === 'boolean' ? next.messages : current.messages,
    associates: typeof next.associates === 'boolean' ? next.associates : current.associates,
    updates: typeof next.updates === 'boolean' ? next.updates : current.updates,
    digest_mode: next.digest_mode === 'off' ? 'off' : next.digest_mode === 'daily' ? 'daily' : current.digest_mode,
  }
  await query(
    `INSERT INTO email_notification_preferences
       (user_id, enabled, deals, payments, messages, associates, updates, digest_mode, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       deals = EXCLUDED.deals,
       payments = EXCLUDED.payments,
       messages = EXCLUDED.messages,
       associates = EXCLUDED.associates,
       updates = EXCLUDED.updates,
       digest_mode = EXCLUDED.digest_mode,
       updated_at = NOW()`,
    [
      userId,
      merged.enabled,
      merged.deals,
      merged.payments,
      merged.messages,
      merged.associates,
      merged.updates,
      merged.digest_mode,
    ],
  )
  return merged
}

export function renderEmailTemplate({
  preheader = '',
  eyebrow = 'ChombuTar Notification',
  headline = 'You have a new update',
  body = '',
  ctaLabel = 'Open in ChombuTar',
  ctaUrl = '',
  settingsUrl = '',
  footerNote = 'You received this email because notifications are enabled for your ChombuTar account.',
}) {
  const safePreheader = escapeHtml(cleanHeader(preheader || headline, 140))
  const safeEyebrow = escapeHtml(cleanHeader(eyebrow, 60))
  const safeHeadline = escapeHtml(cleanHeader(headline, 140))
  const paragraphs = cleanText(body, 3000)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
  const bodyHtml = paragraphs
    .map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#222222;">${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`)
    .join('')
  const resolvedCta = ctaUrl ? safeActionUrl(ctaUrl) : ''
  const resolvedSettings = settingsUrl ? safeActionUrl(settingsUrl) : safeActionUrl('/settings')

  const ctaHtml = resolvedCta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 6px;">
         <tr>
           <td style="border-radius:999px;background:#0A13E6;">
             <a href="${escapeHtml(resolvedCta)}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">
               ${escapeHtml(cleanHeader(ctaLabel, 40) || 'Open in ChombuTar')}
             </a>
           </td>
         </tr>
       </table>`
    : ''

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8"/>
    <meta name="viewport" content="width=device-width,initial-scale=1"/>
    <title>${safeHeadline}</title>
  </head>
  <body style="margin:0;padding:0;background:#F7F3EB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111111;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${safePreheader}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F7F3EB;padding:28px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #E5DFD3;border-radius:16px;overflow:hidden;">
            <tr>
              <td style="padding:20px 28px;border-bottom:1px solid #EFEAE0;background:#ffffff;">
                <span style="font-size:17px;font-weight:900;letter-spacing:-0.02em;color:#0A13E6;">ChombuTar</span>
                <span style="margin-left:8px;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#6E6A61;">${safeEyebrow}</span>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 16px;font-size:22px;line-height:1.25;font-weight:800;color:#111111;">${safeHeadline}</h1>
                ${bodyHtml}
                ${ctaHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px;background:#FAF7F2;border-top:1px solid #EFEAE0;font-size:12px;line-height:1.5;color:#6E6A61;">
                <p style="margin:0 0 6px;">${escapeHtml(cleanHeader(footerNote, 240))}</p>
                ${
                  resolvedSettings
                    ? `<p style="margin:0;"><a href="${escapeHtml(resolvedSettings)}" style="color:#0A13E6;text-decoration:underline;">Manage email preferences</a></p>`
                    : ''
                }
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`

  const textParts = [
    `ChombuTar — ${cleanHeader(eyebrow, 60)}`,
    '',
    cleanHeader(headline, 140),
    '',
    cleanText(body, 3000),
  ]
  if (resolvedCta) {
    textParts.push('', `${cleanHeader(ctaLabel, 40) || 'Open in ChombuTar'}: ${resolvedCta}`)
  }
  textParts.push('', footerNote)
  if (resolvedSettings) {
    textParts.push(`Manage email preferences: ${resolvedSettings}`)
  }

  return { html, text: textParts.join('\n') }
}

export async function verifySmtpConnection() {
  const cfg = smtpSettings()
  if (!cfg.configured) {
    return {
      ok: false,
      error: `Missing environment variables: ${cfg.missingVars.join(', ')}`,
      status: getEmailConfigStatus(),
    }
  }
  try {
    const transporter = getTransporter()
    await transporter.verify()
    return { ok: true, status: getEmailConfigStatus() }
  } catch (err) {
    return { ok: false, error: sanitizeSmtpError(err), status: getEmailConfigStatus() }
  }
}

export async function sendEmail({ to, subject, text, html, replyTo = null }) {
  const recipient = String(to || '').trim().toLowerCase()
  if (!isValidEmail(recipient)) {
    return { ok: false, skipped: true, reason: 'invalid_email', error: 'Invalid recipient email address.' }
  }
  const cfg = smtpSettings()
  if (!cfg.configured) {
    return { ok: false, skipped: true, reason: 'not_configured', error: 'SMTP email delivery is not configured.' }
  }
  const safeSubject = cleanHeader(subject, 160) || 'ChombuTar update'
  const mailOptions = {
    from: cfg.from,
    to: recipient,
    subject: safeSubject,
    text: cleanText(text, 20000),
    ...(html ? { html } : {}),
  }
  if (replyTo && isValidEmail(replyTo)) {
    mailOptions.replyTo = String(replyTo).trim().toLowerCase()
  }

  try {
    const transporter = getTransporter()
    const info = await transporter.sendMail(mailOptions)
    return { ok: true, messageId: info?.messageId || null }
  } catch (err) {
    return { ok: false, error: sanitizeSmtpError(err) }
  }
}

function emailCategoryFor(type) {
  const value = String(type || '').toLowerCase()
  if (/^(vibes_|showroom_|orbit_|verification_|hat_moderation|platform_update|announcement)/.test(value)) {
    return 'updates'
  }
  if (/message|chat|call/.test(value)) return 'messages'
  const lane = notificationLane(value)
  if (lane === 'money') return 'payments'
  if (lane === 'associates') return 'associates'
  if (lane === 'bento') return 'deals'
  return 'updates'
}

function isCriticalEmailType(type) {
  return /^(escrow_|wallet_|withdrawal_|payment_|salary_|booking_cancelled|deal_dispute)/.test(String(type || '').toLowerCase())
}

function isDigestOnlyType(type) {
  return /^(vibes_|showroom_|orbit_|verification_)/.test(String(type || '').toLowerCase())
}

async function logEmailDelivery({
  userId = null,
  notificationId = null,
  category = 'system',
  recipientEmail,
  subject,
  status,
  messageId = null,
  errorMessage = null,
}) {
  try {
    await ensureEmailStorage()
    await query(
      `INSERT INTO email_delivery_logs
         (user_id, notification_id, category, recipient_email, subject, status, provider_message_id, error_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        userId,
        notificationId,
        cleanHeader(category, 40) || 'system',
        cleanHeader(recipientEmail, 254),
        cleanHeader(subject, 160),
        status,
        messageId ? cleanHeader(messageId, 160) : null,
        errorMessage ? cleanHeader(errorMessage, 220) : null,
      ],
    )
  } catch (err) {
    console.error('email delivery log insert failed:', err?.message || err)
  }
}

export async function sendTestEmail({ to, requestedBy = null }) {
  if (!isValidEmail(to)) {
    throw Object.assign(new Error('Enter a valid destination email address.'), { status: 400 })
  }
  const status = getEmailConfigStatus()
  if (!status.configured) {
    throw Object.assign(
      new Error(`SMTP is not configured. Missing: ${status.missingVars.join(', ')}`),
      { status: 503 },
    )
  }
  const subject = 'ChombuTar SMTP test email'
  const { html, text } = renderEmailTemplate({
    eyebrow: 'SMTP Verification',
    headline: 'Your Gmail SMTP setup works!',
    body: `This is a test email from ChombuTar using ${status.provider} (${status.host}:${status.port}).\n\nTransactional alerts, daily digests, and platform updates are ready to deliver.`,
    ctaLabel: 'Open Admin Console',
    ctaUrl: '/admin',
    footerNote: 'Sent by an administrator to verify ChombuTar email delivery.',
  })
  const result = await sendEmail({ to, subject, text, html })
  await logEmailDelivery({
    userId: requestedBy,
    category: 'test',
    recipientEmail: to,
    subject,
    status: result.ok ? 'sent' : 'failed',
    messageId: result.messageId,
    errorMessage: result.error,
  })
  if (!result.ok) {
    throw Object.assign(new Error(result.error || 'Could not send test email.'), { status: 502 })
  }
  return { ok: true, messageId: result.messageId, to: String(to).trim().toLowerCase() }
}

export async function sendOnboardingEmail({
  userId = null,
  to,
  fullName = '',
  username = '',
  role = 'talent',
  isTest = false,
  requestedBy = null,
}) {
  if (!isValidEmail(to)) {
    if (isTest) throw Object.assign(new Error('Enter a valid destination email address.'), { status: 400 })
    return { delivered: false, skipped: true, reason: 'invalid_email' }
  }
  const status = getEmailConfigStatus()
  if (!status.configured) {
    if (isTest) {
      throw Object.assign(
        new Error(`SMTP is not configured. Missing: ${status.missingVars.join(', ')}`),
        { status: 503 },
      )
    }
    return { delivered: false, skipped: true, reason: 'not_configured' }
  }

  const safeName = cleanHeader(fullName, 80)
  const safeUsername = cleanHeader(username, 40).replace(/^[@^]/, '')
  const normalizedRole = ['talent', 'client', 'dual'].includes(String(role || '').toLowerCase())
    ? String(role).toLowerCase()
    : 'talent'

  const greeting = safeName ? `Welcome to ChombuTar, ${safeName}!` : 'Welcome to ChombuTar!'
  const handleLine = safeUsername
    ? `Your handle is ${normalizedRole === 'client' ? safeUsername : `^${safeUsername}`}.`
    : ''

  const roleNextSteps = normalizedRole === 'client'
    ? 'As a Client, your Home Card has been created automatically. You can post opportunities on Bentofield, discover verified talents in the Showroom, and manage your card anytime from the Create tab.'
    : normalizedRole === 'dual'
      ? 'With both Talent and Client access, your Home Card is already live. Add your niches and cover media in the Create tab, showcase your work in the Showroom, and publish or apply to opportunities on Bentofield.'
      : 'Your Home Card has been created automatically so clients and collaborators can discover you on Home. Visit the Create tab to choose your cover photo or video, add your niches, and start showcasing your work in the Showroom.'

  const subject = isTest
    ? 'Welcome to ChombuTar — Own Your Spotlight (Onboarding Test)'
    : 'Welcome to ChombuTar — Own Your Spotlight'

  const bodyLines = [
    [handleLine, 'Own Your Spotlight — your account is ready.'].filter(Boolean).join(' '),
    roleNextSteps,
    'You can also manage your email and push notification preferences anytime under Settings → Notifications.',
  ]
  if (isTest) {
    bodyLines.push(`SMTP verification: delivered via ${status.provider} (${status.host}:${status.port}).`)
  }

  const { html, text } = renderEmailTemplate({
    preheader: 'Your ChombuTar Home Card is live — customise it in Create.',
    eyebrow: isTest ? 'Onboarding Test' : 'Welcome to ChombuTar',
    headline: greeting,
    body: bodyLines.join('\n\n'),
    ctaLabel: isTest ? 'Open Email Settings' : 'Customise Your Home Card',
    ctaUrl: isTest ? '/admin' : '/create',
    footerNote: isTest
      ? 'Sent by an administrator to test the ChombuTar onboarding email over Gmail SMTP.'
      : 'You received this welcome email because you just created a ChombuTar account.',
  })

  const result = await sendEmail({ to, subject, text, html })
  await logEmailDelivery({
    userId: userId || requestedBy,
    category: isTest ? 'onboarding_test' : 'onboarding',
    recipientEmail: to,
    subject,
    status: result.ok ? 'sent' : 'failed',
    messageId: result.messageId,
    errorMessage: result.error,
  })

  if (!result.ok) {
    if (isTest) {
      throw Object.assign(new Error(result.error || 'Could not send onboarding test email.'), { status: 502 })
    }
    return { delivered: false, error: result.error || 'Could not send onboarding email.' }
  }
  return {
    ok: true,
    delivered: true,
    messageId: result.messageId,
    to: String(to).trim().toLowerCase(),
    role: normalizedRole,
  }
}

async function isInsideQuietHours(userId) {
  try {
    const { rows } = await query(
      `SELECT time_zone, quiet_hours_enabled, quiet_hours_start, quiet_hours_end, channel_email
       FROM user_notification_settings
       WHERE user_id = $1`,
      [userId],
    )
    const s = rows[0]
    if (!s) return { blockedByChannel: false, inQuietHours: false }
    if (s.channel_email === false) return { blockedByChannel: true, inQuietHours: false }
    if (!s.quiet_hours_enabled) return { blockedByChannel: false, inQuietHours: false }

    const start = String(s.quiet_hours_start || '22:00')
    const end = String(s.quiet_hours_end || '07:00')
    const tz = String(s.time_zone || 'Africa/Lagos')
    const parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: tz,
    }).format(new Date())
    const toMins = (hhmm) => {
      const [h, m] = hhmm.split(':').map(Number)
      return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
    }
    const nowM = toMins(parts)
    const startM = toMins(start)
    const endM = toMins(end)
    const inQuietHours = startM > endM
      ? nowM >= startM || nowM < endM
      : nowM >= startM && nowM < endM
    return { blockedByChannel: false, inQuietHours }
  } catch {
    return { blockedByChannel: false, inQuietHours: false }
  }
}

export async function sendNotificationEmail(notification) {
  if (!notification?.user_id || !notification?.title) return { delivered: false, skipped: true, reason: 'invalid' }
  if (!isSmtpConfigured()) return { delivered: false, skipped: true, reason: 'not_configured' }
  if (isNoisyNotification(notification.type)) return { delivered: false, skipped: true, reason: 'noisy' }

  const category = emailCategoryFor(notification.type)
  const critical = isCriticalEmailType(notification.type)

  // Leave routine Vibes/Showroom/Orbit updates for the daily email digest.
  if (!critical && isDigestOnlyType(notification.type)) {
    return { delivered: false, skipped: true, reason: 'daily_digest' }
  }

  try {
    await ensureEmailStorage()
    const [userRes, prefs, quiet] = await Promise.all([
      query('SELECT email, full_name, username FROM users WHERE id = $1 LIMIT 1', [notification.user_id]),
      getEmailPreferences(notification.user_id),
      isInsideQuietHours(notification.user_id),
    ])
    const user = userRes.rows[0]
    if (!user?.email || !isValidEmail(user.email)) {
      return { delivered: false, skipped: true, reason: 'no_email' }
    }

    if (!critical) {
      if (!prefs.enabled || quiet.blockedByChannel) {
        return { delivered: false, skipped: true, reason: 'disabled' }
      }
      if (!REQUIRED_EMAIL_CATEGORIES.has(category) && prefs[category] === false) {
        return { delivered: false, skipped: true, reason: 'category_disabled' }
      }
      if (quiet.inQuietHours) {
        return { delivered: false, skipped: true, reason: 'quiet_hours' }
      }
    }

    const subject = cleanHeader(notification.title, 120)
    const eyebrowMap = {
      deals: 'Booking & Deals',
      payments: 'Payments & Wallet',
      messages: 'Message Alert',
      associates: 'Associates',
      updates: 'Platform Update',
    }
    const { html, text } = renderEmailTemplate({
      eyebrow: eyebrowMap[category] || 'Notification',
      headline: notification.title,
      body: notification.body || 'Open ChombuTar to view the full details of this notification.',
      ctaLabel: 'View Details',
      ctaUrl: notification.link_url || '/notifications',
    })

    const result = await sendEmail({ to: user.email, subject, text, html })
    await logEmailDelivery({
      userId: notification.user_id,
      notificationId: notification.id || null,
      category,
      recipientEmail: user.email,
      subject,
      status: result.ok ? 'sent' : 'failed',
      messageId: result.messageId,
      errorMessage: result.error,
    })
    return { delivered: result.ok, messageId: result.messageId || null, error: result.error || null }
  } catch (err) {
    console.error('notification email failed:', err?.message || err)
    return { delivered: false, error: true }
  }
}

export async function dispatchDailyEmailDigest() {
  if (!isSmtpConfigured()) return { processed: 0, claimed: 0, delivered: 0, failed: 0, skipped: 'not_configured' }
  await ensureEmailStorage()
  const day = new Date().toISOString().slice(0, 10)
  const started = Date.now()
  const { rows } = await query(
    `SELECT n.user_id, u.email,
        COUNT(*) FILTER (WHERE n.type LIKE 'vibes_%')::int AS vibes_count,
        COUNT(*) FILTER (WHERE n.type ~ '^(showroom_|orbit_|verification_|hat_moderation)')::int AS fame_count,
        COUNT(*) FILTER (WHERE n.type LIKE 'employment_%' OR n.type LIKE 'match_%')::int AS match_count
     FROM notifications n
     JOIN users u ON u.id = n.user_id
     LEFT JOIN email_notification_preferences ep ON ep.user_id = n.user_id
     WHERE n.created_at >= NOW() - INTERVAL '24 hours'
       AND n.read_at IS NULL
       AND n.deleted_at IS NULL
       AND u.email IS NOT NULL AND u.email <> ''
       AND COALESCE(ep.enabled, true) = true
       AND COALESCE(ep.digest_mode, 'daily') = 'daily'
       AND n.type ~ '^(vibes_|showroom_|orbit_|verification_|hat_moderation|employment_|match_)'
     GROUP BY n.user_id, u.email
     ORDER BY n.user_id
     LIMIT 100`,
  )

  let delivered = 0
  let claimed = 0
  let failed = 0

  for (let i = 0; i < rows.length; i += 5) {
    if (Date.now() - started > 40000) break
    const batch = rows.slice(i, i + 5)
    await Promise.allSettled(
      batch.map(async (item) => {
        if (!isValidEmail(item.email)) return
        const { rows: claim } = await query(
          `INSERT INTO email_daily_digests (user_id, digest_day, status)
           VALUES ($1, $2, 'sending')
           ON CONFLICT DO NOTHING
           RETURNING user_id`,
          [item.user_id, day],
        )
        if (!claim.length) return
        claimed++

        const lines = []
        if (item.fame_count) lines.push(`• ${item.fame_count} Showroom, Orbit or verification ${item.fame_count === 1 ? 'update' : 'updates'}`)
        if (item.vibes_count) lines.push(`• ${item.vibes_count} Vibes & Hits ${item.vibes_count === 1 ? 'update' : 'updates'}`)
        if (item.match_count) lines.push(`• ${item.match_count} match or opportunity ${item.match_count === 1 ? 'alert' : 'alerts'}`)

        const subject = 'Your ChombuTar daily digest'
        const { html, text } = renderEmailTemplate({
          eyebrow: 'Daily Digest',
          headline: 'Here is what you missed on ChombuTar',
          body: `You have unread updates from the last 24 hours:\n\n${lines.join('\n')}\n\nSign in to review and respond.`,
          ctaLabel: 'Open Notifications',
          ctaUrl: '/notifications',
          footerNote: 'You receive one daily summary when you have unread updates. Switch to Off anytime in Settings.',
        })

        const result = await sendEmail({ to: item.email, subject, text, html })
        await logEmailDelivery({
          userId: item.user_id,
          category: 'digest',
          recipientEmail: item.email,
          subject,
          status: result.ok ? 'sent' : 'failed',
          messageId: result.messageId,
          errorMessage: result.error,
        })

        if (result.ok) {
          delivered++
          await query(
            `UPDATE email_daily_digests SET status = 'sent', sent_at = NOW() WHERE user_id = $1 AND digest_day = $2`,
            [item.user_id, day],
          )
        } else {
          failed++
          await query(
            `DELETE FROM email_daily_digests WHERE user_id = $1 AND digest_day = $2 AND status = 'sending'`,
            [item.user_id, day],
          )
        }
      }),
    )
  }

  return { processed: rows.length, claimed, delivered, failed }
}

export async function sendPlatformUpdateBroadcast({
  adminId,
  subject,
  headline,
  body,
  linkUrl = '/notifications',
  audience = 'admins_only',
}) {
  await ensureEmailStorage()
  if (!isSmtpConfigured()) {
    throw Object.assign(new Error('SMTP is not configured on the server yet.'), { status: 503 })
  }
  const cleanSubject = cleanHeader(subject, 140)
  const cleanHeadline = cleanHeader(headline || subject, 140)
  const cleanBody = cleanText(body, 4000)
  const safeAudience = VALID_AUDIENCES.has(audience) ? audience : 'admins_only'
  const cleanLink = safeRelativeLink(linkUrl)

  if (cleanSubject.length < 3) throw Object.assign(new Error('Subject must be at least 3 characters.'), { status: 400 })
  if (cleanBody.length < 10) throw Object.assign(new Error('Message body must be at least 10 characters.'), { status: 400 })

  let sql = `
    SELECT u.id, u.email
    FROM users u
    LEFT JOIN email_notification_preferences ep ON ep.user_id = u.id
    WHERE u.email IS NOT NULL AND u.email <> ''
      AND COALESCE(ep.enabled, true) = true
      AND COALESCE(ep.updates, true) = true
  `
  if (safeAudience === 'admins_only') {
    sql = `
      SELECT u.id, u.email
      FROM users u
      WHERE u.is_admin = true AND u.email IS NOT NULL AND u.email <> ''
    `
  } else if (safeAudience === 'talents') {
    sql += ` AND LOWER(COALESCE(u.role, '')) IN ('talent', 'both')`
  } else if (safeAudience === 'clients') {
    sql += ` AND LOWER(COALESCE(u.role, '')) IN ('client', 'both')`
  }
  sql += ` ORDER BY u.created_at DESC LIMIT 200`

  const { rows: recipients } = await query(sql)
  const validRecipients = recipients.filter((r) => isValidEmail(r.email))

  const { html, text } = renderEmailTemplate({
    eyebrow: 'Platform Update',
    headline: cleanHeadline,
    body: cleanBody,
    ctaLabel: 'Explore Update',
    ctaUrl: cleanLink,
    footerNote: 'You received this announcement because platform updates are enabled in your ChombuTar email settings.',
  })

  let sentCount = 0
  let failedCount = 0

  for (let i = 0; i < validRecipients.length; i += 5) {
    const batch = validRecipients.slice(i, i + 5)
    await Promise.allSettled(
      batch.map(async (recipient) => {
        const res = await sendEmail({ to: recipient.email, subject: cleanSubject, text, html })
        await logEmailDelivery({
          userId: recipient.id,
          category: 'updates',
          recipientEmail: recipient.email,
          subject: cleanSubject,
          status: res.ok ? 'sent' : 'failed',
          messageId: res.messageId,
          errorMessage: res.error,
        })
        if (res.ok) {
          sentCount++
          // Also record an in-app notification so subscribers see it inside the app.
          await query(
            `INSERT INTO notifications (user_id, type, title, body, link_url, metadata)
             VALUES ($1, 'platform_update', $2, $3, $4, $5::jsonb)`,
            [
              recipient.id,
              cleanSubject.slice(0, 120),
              cleanBody.replace(/\s+/g, ' ').slice(0, 500),
              cleanLink,
              JSON.stringify({ broadcast: true, audience: safeAudience }),
            ],
          ).catch(() => {})
        } else {
          failedCount++
        }
      }),
    )
  }

  const { rows: inserted } = await query(
    `INSERT INTO email_broadcasts
       (admin_id, subject, headline, body, link_url, audience, recipients_count, sent_count, failed_count)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, subject, audience, recipients_count, sent_count, failed_count, created_at`,
    [
      adminId,
      cleanSubject,
      cleanHeadline,
      cleanBody,
      cleanLink,
      safeAudience,
      validRecipients.length,
      sentCount,
      failedCount,
    ],
  )

  return {
    ok: true,
    broadcast: inserted[0],
    recipientsCount: validRecipients.length,
    sentCount,
    failedCount,
  }
}

export async function getAdminEmailOverview() {
  await ensureEmailStorage()
  const [summaryRes, logsRes, broadcastsRes] = await Promise.all([
    query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'skipped')::int AS skipped
      FROM email_delivery_logs
      WHERE created_at >= NOW() - INTERVAL '7 days'
    `),
    query(`
      SELECT id, category, recipient_email, subject, status, error_message, created_at
      FROM email_delivery_logs
      ORDER BY created_at DESC
      LIMIT 15
    `),
    query(`
      SELECT id, subject, audience, recipients_count, sent_count, failed_count, created_at
      FROM email_broadcasts
      ORDER BY created_at DESC
      LIMIT 10
    `),
  ])

  return {
    status: getEmailConfigStatus(),
    stats7d: summaryRes.rows[0] || { sent: 0, failed: 0, skipped: 0 },
    recentLogs: logsRes.rows.map((r) => ({
      ...r,
      recipient_masked: maskEmail(r.recipient_email),
      recipient_email: undefined,
    })),
    broadcasts: broadcastsRes.rows,
  }
}
