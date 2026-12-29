import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, EyeOff, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import { api, businessApi } from '../lib/api.js'
import { isGoogleAuthAvailable, signInWithGooglePopup } from '../lib/firebase.js'
import { safeAuthReturnPath, parseGuestResume } from '../lib/guestIntent.js'
import '../styles/auth.css'

function GoogleBadgeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
      <path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.08.72-2.46 1.16-4.23 1.16-3.26 0-6.02-2.2-7-5.16H1.01v3.14C3.03 21.14 7.19 24 12 24Z" />
      <path fill="#FBBC05" d="M5 14c-.25-.74-.39-1.54-.39-2.36s.14-1.62.39-2.36V6.14H1.01C.37 7.42 0 8.86 0 11.64s.37 4.22 1.01 5.5L5 14Z" />
      <path fill="#EA4335" d="M12 4.75c1.79 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.19 0 3.03 2.86 1.01 6.86l3.99 3.14c.98-2.96 3.74-5.25 7-5.25Z" />
    </svg>
  )
}

const LEGAL = {
  terms: {
    title: 'Terms of Service',
    body: 'ChombuTar is a talent marketplace connecting clients and service providers. Only authorized account holders may use services. Gig deals have a disclosed 5% service charge recorded when a deal is sealed. Funded booking payments are managed through staged escrow checkpoints; disputes may delay settlement, and refunds only cover eligible unreleased funds. Full-time employment salary-tracking fees are charged monthly to both parties under the published fee terms. Your services, venue access and obligations are governed by applicable booking rules and any legally enforceable terms you accept. This short summary is not a complete services contract.',
  },
  privacy: {
    title: 'Privacy Policy',
    body: 'We store account details (name, username, email, role, location) to operate the marketplace. We do not sell your personal data. Session cookies are httpOnly JWTs. You may request account deletion by contacting support.',
  },
  vendor: {
    title: 'Vendor Affiliate Agreement',
    body: 'Subscribers must accurately represent their qualifications and their media rights, avoid spam and impersonation, follow marketplace and publishing rules, and pay applicable disclosed transaction fees. Marketplace service charges are separate from any independently agreed affiliate reward. Violations can lead to moderation or suspension.',
  },
  cookie: {
    title: 'Cookie Policy',
    body: 'We use essential session cookies to keep you signed in. We do not use third-party advertising cookies in this build.',
  },
}

/**
 * Reusable Sign Up / Login / Google Onboarding / Password Recovery card.
 * Powers both the standalone /auth route and the in-page Landing modal overlay.
 */
export default function AuthFormCard({ initialMode = null, embedded = false, onClose = null }) {
  const { login, register, googleAuth } = useAuth()
  const navigate = useNavigate()
  const nextVibe = safeAuthReturnPath(new URLSearchParams(window.location.search).get('next'))
  const returningTo = parseGuestResume(nextVibe)

  const [recoveryToken, setRecoveryToken] = useState(() =>
    embedded ? '' : new URLSearchParams(window.location.search).get('reset') || '',
  )
  const [mode, setMode] = useState(() => {
    if (initialMode) return initialMode
    const params = new URLSearchParams(window.location.search)
    return params.has('reset') ? 'reset' : params.get('mode') === 'signup' ? 'signup' : 'login'
  }) // signup | login | forgot | reset | google-onboarding

  const [submitting, setSubmitting] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [googlePending, setGooglePending] = useState(null) // { idToken, email } in memory only
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [legalKey, setLegalKey] = useState(null)
  const [socialNote, setSocialNote] = useState(null)

  // Signup
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [userStatus, setUserStatus] = useState(null) // checking | available | taken | invalid
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('talent')
  const [accountType, setAccountType] = useState('individual') // individual | business
  const [businessName, setBusinessName] = useState('')
  const [businessCategory, setBusinessCategory] = useState('Brand / Advertiser')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [agreed, setAgreed] = useState(false)

  // Account recovery
  const [recoveryEmail, setRecoveryEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('')

  // Login
  const [loginId, setLoginId] = useState('')
  const [loginPass, setLoginPass] = useState('')
  const [showLoginPass, setShowLoginPass] = useState(false)

  const debounceRef = useRef(null)
  const errorRef = useRef(null)

  useEffect(() => {
    if (embedded && initialMode && (initialMode === 'signup' || initialMode === 'login')) {
      setMode(initialMode)
      setError('')
      setSuccess('')
    }
  }, [embedded, initialMode])

  useEffect(() => {
    if (!embedded && new URLSearchParams(window.location.search).has('reset')) {
      // Do not leave the recovery token in browser history or outgoing links.
      window.history.replaceState(window.history.state, '', '/auth')
    }
  }, [embedded])

  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [error])

  useEffect(() => {
    const u = username.trim().replace(/^@/, '')
    if (!u) {
      setUserStatus(null)
      return
    }
    setUserStatus('checking')
    clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      try {
        const data = await api.usernameCheck(u)
        setUserStatus(data.status)
      } catch {
        setUserStatus('invalid')
      }
    }, 600)
    return () => clearTimeout(debounceRef.current)
  }, [username])

  function switchMode(next) {
    setRecoveryToken('')
    if (next !== 'google-onboarding') setGooglePending(null)
    setMode(next)
    setError('')
    setSuccess('')
  }

  async function handleSignup(e) {
    e.preventDefault()
    setError('')
    setSuccess('')

    const u = username.trim().replace(/^@/, '')
    if (!fullName.trim() || fullName.trim().length < 2) {
      setError('Enter your full name.')
      return
    }
    if (userStatus !== 'available') {
      setError(userStatus === 'taken' ? 'That username is taken.' : 'Choose an available username.')
      return
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address.')
      return
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    if (!agreed) {
      setError('Review and agree to ChombuTar’s Terms of Service and Vendor Agreement.')
      return
    }

    if (accountType === 'business' && businessName.trim().length < 2) {
      setError('Enter your business or organisation name.')
      return
    }

    setSubmitting(true)
    try {
      await register({
        fullName: fullName.trim(),
        username: u,
        email: email.trim(),
        password,
        role: accountType === 'business' ? 'client' : role,
        accountType,
        ...(accountType === 'business'
          ? { businessName: businessName.trim(), businessCategory: businessCategory.trim() || 'Brand / Advertiser' }
          : {}),
        country: 'Nigeria',
      })
      let targetPath = nextVibe || '/profile'
      if (accountType === 'business') {
        targetPath = '/business'
        try {
          const mine = await businessApi.listMine()
          if (mine?.businesses?.[0]?.id) targetPath = `/business/${mine.businesses[0].id}`
        } catch {
          targetPath = '/business'
        }
      }
      setSuccess(
        accountType === 'business'
          ? 'Welcome! Your Business / Advertiser workspace is ready.'
          : returningTo
            ? `Welcome! You are back with ^${returningTo.username}.`
            : 'Welcome! Claim your Bronze Niche Card.',
      )
      setTimeout(() => {
        onClose?.()
        navigate(targetPath, { replace: true })
      }, 900)
    } catch (err) {
      setError(err.message || 'Could not create account.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleLogin(e) {
    e.preventDefault()
    setError('')
    setSuccess('')
    if (!loginId.trim() || !loginPass) {
      setError('Enter your email and password.')
      return
    }
    setSubmitting(true)
    try {
      await login({ email: loginId.trim(), password: loginPass })
      setSuccess(returningTo ? `Welcome back! Returning to ^${returningTo.username}.` : 'Welcome back — you are signed in.')
      setTimeout(() => {
        onClose?.()
        navigate(nextVibe || '/', { replace: true })
      }, 700)
    } catch (err) {
      setError(err.message || 'Could not sign in.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleGoogleSignIn() {
    if (submitting || googleBusy) return
    setError('')
    setSuccess('')
    if (!isGoogleAuthAvailable()) {
      setError('Google sign-in is not configured for this environment yet.')
      return
    }
    setGoogleBusy(true)
    try {
      const popup = await signInWithGooglePopup()
      const data = await googleAuth({ idToken: popup.idToken })
      if (data?.needsOnboarding && data?.profile) {
        setGooglePending({ idToken: popup.idToken, email: data.profile.email })
        setFullName(data.profile.fullName || popup.fullName || '')
        setUsername(data.profile.suggestedUsername || '')
        setRole('talent')
        setAgreed(false)
        setMode('google-onboarding')
        return
      }
      setSuccess(returningTo ? `Welcome back! Returning to ^${returningTo.username}.` : 'Welcome back — signed in with Google.')
      setTimeout(() => {
        onClose?.()
        navigate(nextVibe || '/', { replace: true })
      }, 700)
    } catch (err) {
      setError(err.message || 'Could not sign in with Google.')
    } finally {
      setGoogleBusy(false)
    }
  }

  async function handleGoogleOnboarding(e) {
    e.preventDefault()
    if (!googlePending?.idToken || submitting) return
    setError('')
    setSuccess('')

    const u = username.trim().replace(/^@/, '')
    if (!fullName.trim() || fullName.trim().length < 2) {
      setError('Enter your full name.')
      return
    }
    if (userStatus === 'taken' || userStatus === 'invalid') {
      setError(userStatus === 'taken' ? 'That username is taken.' : 'Choose a valid username.')
      return
    }
    if (!u) {
      setError('Choose a username.')
      return
    }
    if (!agreed) {
      setError('Review and agree to ChombuTar’s Terms of Service and Vendor Agreement.')
      return
    }

    setSubmitting(true)
    try {
      await googleAuth({
        idToken: googlePending.idToken,
        fullName: fullName.trim(),
        username: u,
        role,
        agreed: true,
        country: 'Nigeria',
      })
      setGooglePending(null)
      setSuccess(returningTo ? `Welcome! You are back with ^${returningTo.username}.` : 'Welcome! Claim your Bronze Niche Card.')
      setTimeout(() => {
        onClose?.()
        navigate(nextVibe || '/profile', { replace: true })
      }, 900)
    } catch (err) {
      if (err.status === 401) {
        setGooglePending(null)
        setMode('login')
      }
      setError(err.message || 'Could not finish Google sign-up.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRecovery(event) {
    event.preventDefault()
    if (submitting) return
    setError('')
    setSuccess('')
    if (mode === 'reset' && newPassword !== newPasswordConfirm) {
      setError('Passwords do not match.')
      return
    }
    setSubmitting(true)
    try {
      if (mode === 'forgot') {
        const result = await api.requestPasswordReset(recoveryEmail.trim())
        setSuccess(result.message || 'If an account exists, an email will be sent.')
      } else {
        const result = await api.completePasswordReset(recoveryToken, newPassword)
        setRecoveryToken('')
        setNewPassword('')
        setNewPasswordConfirm('')
        setMode('login')
        setSuccess(result.message || 'Your password was changed. Please sign in.')
      }
    } catch (err) {
      setError(err.message || 'Password recovery could not be completed.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <div className="v9-card relative">
        <div className="v9-card-inner">
          {embedded && onClose && (
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#6B7280]">ChombuTar account</span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close authentication dialog"
                className="grid h-10 w-10 place-items-center rounded-full border border-black/10 bg-white text-[#374151] transition-colors hover:bg-[#F5F3EF] hover:text-[#111827] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="v9-switch" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={mode === 'signup' ? 'active' : ''}
              onClick={() => switchMode('signup')}
            >
              Sign Up
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={mode === 'login' ? 'active' : ''}
              onClick={() => switchMode('login')}
            >
              Login
            </button>
          </div>

          {success && <div className="v9-success-banner" role="status">{success}</div>}
          {error && <div ref={errorRef} className="v9-error" role="alert">{error}</div>}

          {mode === 'signup' ? (
            <form onSubmit={handleSignup} noValidate>
              <h2 className="v9-title">Create your spotlight</h2>
              <p className="v9-sub">Join ChombuTar and own your stage.</p>

              <button
                type="button"
                className="v9-google-btn"
                onClick={handleGoogleSignIn}
                disabled={submitting || googleBusy}
              >
                <GoogleBadgeIcon />
                <span>{googleBusy ? 'Connecting to Google…' : 'Continue with Google'}</span>
              </button>
              <div className="v9-or">Or sign up with email</div>

              <div className="v9-field">
                <label htmlFor="fullName">Full name</label>
                <input
                  id="fullName"
                  placeholder="Alex Morgan"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>

              <div className="v9-field">
                <label htmlFor="username">Username</label>
                <div className="v9-username">
                  <span className="prefix">@</span>
                  <input
                    id="username"
                    placeholder="amara_dance"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value.replace(/\s/g, ''))}
                    required
                  />
                  {userStatus && (
                    <span className={`v9-pill ${userStatus}`}>
                      {userStatus === 'checking' && 'Checking...'}
                      {userStatus === 'available' && 'Available'}
                      {userStatus === 'taken' && 'Taken'}
                      {userStatus === 'invalid' && 'Invalid'}
                    </span>
                  )}
                </div>
              </div>

              <div className="v9-field">
                <label htmlFor="email">Email</label>
                <input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="v9-field">
                <label htmlFor="accountType">Account type</label>
                <select
                  id="accountType"
                  value={accountType}
                  onChange={(e) => setAccountType(e.target.value)}
                  required
                >
                  <option value="individual">Individual / Talent Account</option>
                  <option value="business">Business / Advertiser Account</option>
                </select>
              </div>

              {accountType === 'business' ? (
                <>
                  <div className="v9-field">
                    <label htmlFor="businessName">Business or organisation name</label>
                    <input
                      id="businessName"
                      placeholder="e.g. Lagos Soundworks Ltd"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="v9-field">
                    <label htmlFor="businessCategory">Business category</label>
                    <input
                      id="businessCategory"
                      placeholder="Brand, Agency, Label, Sponsor"
                      value={businessCategory}
                      onChange={(e) => setBusinessCategory(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <div className="v9-field">
                  <label htmlFor="role">I am a</label>
                  <select id="role" value={role} onChange={(e) => setRole(e.target.value)} required>
                    <option value="talent">Talent — showcase my work</option>
                    <option value="client">Client — find and hire talent</option>
                  </select>
                </div>
              )}

              <div className="v9-field">
                <label htmlFor="password">Password</label>
                <div className="v9-pass-wrap">
                  <input
                    id="password"
                    type={showPass ? 'text' : 'password'}
                    placeholder="At least 8 characters"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                  />
                  <button type="button" className="eye" onClick={() => setShowPass((v) => !v)} aria-label="Toggle password">
                    {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="v9-field">
                <label htmlFor="confirm">Confirm password</label>
                <div className="v9-pass-wrap">
                  <input
                    id="confirm"
                    type={showConfirm ? 'text' : 'password'}
                    placeholder="Re-enter password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    required
                    minLength={8}
                  />
                  <button type="button" className="eye" onClick={() => setShowConfirm((v) => !v)} aria-label="Toggle confirm password">
                    {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {confirm && password !== confirm && (
                  <p className="mt-1.5 text-[12px] font-semibold text-red-700">
                    Passwords do not match
                  </p>
                )}
              </div>

              <label className="v9-check">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                <span>
                  I have read and agree to{' '}
                  <a href="#terms" onClick={(e) => { e.preventDefault(); setLegalKey('terms') }}>
                    ChombuTar Terms of Service
                  </a>{' '}
                  and{' '}
                  <a href="#vendor" onClick={(e) => { e.preventDefault(); setLegalKey('vendor') }}>
                    Marketplace &amp; Vendor Agreement
                  </a>
                  . I understand the disclosed fees and escrow rules.
                </span>
              </label>

              <button className="v9-cta" type="submit" disabled={submitting || googleBusy}>
                {submitting ? 'Creating…' : 'Create Account — Own Your Spotlight'}
              </button>

              <p className="v9-helper">
                Already have an account?{' '}
                <button type="button" onClick={() => switchMode('login')}>
                  Login
                </button>
              </p>
            </form>
          ) : mode === 'google-onboarding' && googlePending ? (
            <form onSubmit={handleGoogleOnboarding} noValidate>
              <h2 className="v9-title">Finish your spotlight</h2>
              <p className="v9-sub">Choose your ChombuTar handle and account role to complete Google sign-up.</p>

              <div className="v9-google-verified" role="status">
                <GoogleBadgeIcon />
                <span>Verified Google account: <strong>{googlePending.email}</strong></span>
              </div>

              <div className="v9-field">
                <label htmlFor="googleFullName">Full name</label>
                <input
                  id="googleFullName"
                  placeholder="Alex Morgan"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>

              <div className="v9-field">
                <label htmlFor="googleUsername">Username</label>
                <div className="v9-username">
                  <span className="prefix">@</span>
                  <input
                    id="googleUsername"
                    placeholder="amara_dance"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value.replace(/\s/g, ''))}
                    required
                  />
                  {userStatus && (
                    <span className={`v9-pill ${userStatus}`}>
                      {userStatus === 'checking' && 'Checking...'}
                      {userStatus === 'available' && 'Available'}
                      {userStatus === 'taken' && 'Taken'}
                      {userStatus === 'invalid' && 'Invalid'}
                    </span>
                  )}
                </div>
              </div>

              <div className="v9-field">
                <label htmlFor="googleRole">I am a</label>
                <select id="googleRole" value={role} onChange={(e) => setRole(e.target.value)} required>
                  <option value="talent">Talent — showcase my work</option>
                  <option value="client">Client — find and hire talent</option>
                </select>
              </div>

              <label className="v9-check">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                <span>
                  I have read and agree to{' '}
                  <a href="#terms" onClick={(e) => { e.preventDefault(); setLegalKey('terms') }}>
                    ChombuTar Terms of Service
                  </a>{' '}
                  and{' '}
                  <a href="#vendor" onClick={(e) => { e.preventDefault(); setLegalKey('vendor') }}>
                    Marketplace &amp; Vendor Agreement
                  </a>
                  . I understand the disclosed fees and escrow rules.
                </span>
              </label>

              <button className="v9-cta" type="submit" disabled={submitting}>
                {submitting ? 'Creating…' : 'Complete Google Sign Up — Own Your Spotlight'}
              </button>

              <p className="v9-helper">
                <button type="button" onClick={() => switchMode('login')}>
                  Use a different account
                </button>
              </p>
            </form>
          ) : mode === 'forgot' ? (
            <form onSubmit={handleRecovery}>
              <h2 className="v9-title">Reset your password</h2>
              <p className="v9-sub">Enter your registered email. We will send a one-use link valid for 30 minutes.</p>
              <div className="v9-field">
                <label htmlFor="recovery-email">Email</label>
                <input
                  id="recovery-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
              <button className="v9-cta" type="submit" disabled={submitting || !recoveryEmail.trim()}>
                {submitting ? 'Sending…' : 'Send recovery link'}
              </button>
              <p className="v9-helper"><button type="button" onClick={() => switchMode('login')}>Back to login</button></p>
            </form>
          ) : mode === 'reset' ? (
            <form onSubmit={handleRecovery}>
              <h2 className="v9-title">Choose a new password</h2>
              <p className="v9-sub">Your recovery link is single-use and expires after 30 minutes.</p>
              <div className="v9-field">
                <label htmlFor="new-password">New password</label>
                <input
                  id="new-password"
                  type="password"
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="v9-field">
                <label htmlFor="confirm-new-password">Confirm password</label>
                <input
                  id="confirm-new-password"
                  type="password"
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  required
                  value={newPasswordConfirm}
                  onChange={(e) => setNewPasswordConfirm(e.target.value)}
                />
              </div>
              <button
                className="v9-cta"
                type="submit"
                disabled={submitting || newPassword.length < 8 || newPassword !== newPasswordConfirm}
              >
                {submitting ? 'Updating…' : 'Update password'}
              </button>
              <p className="v9-helper"><button type="button" onClick={() => switchMode('login')}>Back to login</button></p>
            </form>
          ) : (
            <form onSubmit={handleLogin} noValidate>
              <h2 className="v9-title">Welcome back</h2>
              <p className="v9-sub">Own your spotlight. Sign in to continue.</p>

              <div className="v9-field">
                <label htmlFor="loginEmail">Email</label>
                <input
                  id="loginEmail"
                  type="email"
                  placeholder="you@example.com"
                  autoComplete="email"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  required
                />
              </div>

              <div className="v9-field">
                <label htmlFor="loginPassword">Password</label>
                <div className="v9-pass-wrap">
                  <input
                    id="loginPassword"
                    type={showLoginPass ? 'text' : 'password'}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    value={loginPass}
                    onChange={(e) => setLoginPass(e.target.value)}
                    required
                  />
                  <button type="button" className="eye" onClick={() => setShowLoginPass((v) => !v)} aria-label="Toggle password">
                    {showLoginPass ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="v9-forgot">
                <button type="button" onClick={() => { setRecoveryEmail(loginId); switchMode('forgot') }}>
                  Forgot password?
                </button>
              </div>

              <button className="v9-cta" type="submit" disabled={submitting}>
                {submitting ? 'Signing in…' : 'Login — Own Your Spotlight'}
              </button>

              <div className="v9-or">Or continue with</div>
              <div className="v9-social">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={submitting || googleBusy}
                >
                  <GoogleBadgeIcon />
                  <span>{googleBusy ? 'Connecting…' : 'Google'}</span>
                </button>
                <button type="button" onClick={() => setSocialNote('Apple sign-in is coming soon.')} disabled={submitting || googleBusy}>
                  <span aria-hidden></span> Apple
                </button>
              </div>

              <p className="v9-helper">
                New to ChombuTar?{' '}
                <button type="button" onClick={() => switchMode('signup')}>
                  Create account
                </button>
              </p>
            </form>
          )}
        </div>

        <div className="v9-card-footer">
          <button type="button" onClick={() => setLegalKey('terms')}>Terms of Service</button>
          <button type="button" onClick={() => setLegalKey('privacy')}>Privacy Policy</button>
          <button type="button" onClick={() => setLegalKey('vendor')}>Vendor Affiliate Agreement</button>
          <button type="button" onClick={() => setLegalKey('cookie')}>Cookie Policy</button>
        </div>
      </div>

      {legalKey && LEGAL[legalKey] && (
        <div className="v9-modal-overlay" role="dialog" aria-modal="true" onClick={() => setLegalKey(null)}>
          <div className="v9-modal" onClick={(e) => e.stopPropagation()}>
            <h3>{LEGAL[legalKey].title}</h3>
            <p>{LEGAL[legalKey].body}</p>
            <div className="close-row">
              <button type="button" onClick={() => setLegalKey(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {socialNote && (
        <div className="v9-modal-overlay" role="dialog" aria-modal="true" onClick={() => setSocialNote(null)}>
          <div className="v9-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Coming soon</h3>
            <p>{socialNote}</p>
            <div className="close-row">
              <button type="button" onClick={() => setSocialNote(null)}>
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
