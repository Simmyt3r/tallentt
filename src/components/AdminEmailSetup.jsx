import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Mail, RefreshCw, Send, ShieldCheck, XCircle } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'

const AUDIENCE_LABELS = {
  admins_only: 'Admins only (test)',
  all_opted_in: 'All opted-in subscribers',
  talents: 'Opted-in Talents',
  clients: 'Opted-in Clients',
}

export default function AdminEmailSetup() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [testTo, setTestTo] = useState(user?.email || '')
  const [testRole, setTestRole] = useState('talent')

  const [subject, setSubject] = useState('')
  const [headline, setHeadline] = useState('')
  const [body, setBody] = useState('')
  const [linkUrl, setLinkUrl] = useState('/notifications')
  const [audience, setAudience] = useState('admins_only')
  const [confirmBroadcast, setConfirmBroadcast] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await api.getAdminEmailConfig()
      setData(result)
    } catch (err) {
      setError(err.message || 'Could not load email configuration.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (!testTo && user?.email) setTestTo(user.email)
  }, [testTo, user?.email])

  async function verifyConnection() {
    setBusy('verify')
    setError('')
    setNotice('')
    try {
      const result = await api.verifyAdminSmtp()
      if (result.ok) {
        setNotice(`Connected to ${result.status?.provider || 'SMTP'} (${result.status?.host}:${result.status?.port}) successfully.`)
      } else {
        setError(result.error || 'Could not verify SMTP connection.')
      }
      await load()
    } catch (err) {
      setError(err.message || 'Could not verify SMTP connection.')
    } finally {
      setBusy('')
    }
  }

  async function handleTestEmail(e) {
    e.preventDefault()
    if (!testTo.trim()) return
    setBusy('test')
    setError('')
    setNotice('')
    try {
      const res = await api.sendAdminTestEmail(testTo.trim())
      setNotice(`Test email sent to ${res.to}.`)
      await load()
    } catch (err) {
      setError(err.message || 'Failed to send test email.')
    } finally {
      setBusy('')
    }
  }

  async function handleOnboardingTestEmail() {
    if (!testTo.trim()) return
    setBusy('onboarding_test')
    setError('')
    setNotice('')
    try {
      const res = await api.sendAdminOnboardingTestEmail(testTo.trim(), testRole)
      setNotice(`Onboarding test email (${res.role}) sent to ${res.to}.`)
      await load()
    } catch (err) {
      setError(err.message || 'Failed to send onboarding test email.')
    } finally {
      setBusy('')
    }
  }

  async function handleSendBroadcast(e) {
    e.preventDefault()
    if (subject.trim().length < 3 || body.trim().length < 10) {
      setError('Provide a subject (3+ characters) and message body (10+ characters).')
      return
    }
    if (!confirmBroadcast) {
      setError('')
      setConfirmBroadcast(true)
      return
    }
    setBusy('broadcast')
    setConfirmBroadcast(false)
    setError('')
    setNotice('')
    try {
      const res = await api.sendAdminEmailUpdate({
        subject: subject.trim(),
        headline: headline.trim() || subject.trim(),
        body: body.trim(),
        linkUrl: linkUrl.trim() || '/notifications',
        audience,
      })
      setNotice(`Update sent to ${res.sentCount} of ${res.recipientsCount} recipients${res.failedCount ? ` (${res.failedCount} failed)` : ''}.`)
      setSubject('')
      setHeadline('')
      setBody('')
      await load()
    } catch (err) {
      setError(err.message || 'Failed to send platform update.')
    } finally {
      setBusy('')
    }
  }

  const status = data?.status
  const stats = data?.stats7d || { sent: 0, failed: 0, skipped: 0 }

  return (
    <div className="space-y-6 p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/10 pb-5">
        <div className="flex gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] border border-[#0A13E6]/15 bg-[#EEF0FF] text-[#0A13E6]">
            <Mail size={19} />
          </span>
          <div>
            <h2 className="text-[16px] font-black">Email &amp; Platform Updates (Gmail SMTP)</h2>
            <p className="mt-0.5 text-[12px] text-black/55">
              Credentials stay strictly in server environment variables. Test your Gmail SMTP connection and send updates to opted-in subscribers.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 text-[11px] font-bold hover:border-black disabled:opacity-50"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] font-semibold text-red-700">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-[12px] font-semibold text-blue-900">
          {notice}
        </p>
      )}

      {status && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-2xl border border-black/10 bg-[#FAF7F2] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-black">SMTP Status</h3>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-bold ${status.configured ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                {status.configured ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                {status.configured ? 'Configured' : 'Not configured'}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-black/45">Provider</dt>
                <dd className="font-semibold">{status.provider}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-black/45">Host &amp; Port</dt>
                <dd className="font-semibold tabular-nums">{status.host}:{status.port} ({status.secure ? 'SSL' : 'STARTTLS'})</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-black/45">Account</dt>
                <dd className="font-semibold">{status.userMasked || '—'}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-black/45">From Header</dt>
                <dd className="truncate font-semibold">{status.from || '—'}</dd>
              </div>
            </dl>
            {!status.configured && (
              <div className="rounded-xl border border-amber-200 bg-white p-3 text-[11.5px] leading-relaxed text-black/75">
                <p className="font-bold text-amber-900">Set these server environment variables:</p>
                <ul className="mt-1.5 list-disc space-y-0.5 pl-4 font-mono text-[11px]">
                  <li>SMTP_HOST=smtp.gmail.com</li>
                  <li>SMTP_PORT=465</li>
                  <li>SMTP_SECURE=true</li>
                  <li>SMTP_USER=your-address@gmail.com</li>
                  <li>SMTP_PASS=your-16-char-app-password</li>
                  <li>SMTP_FROM=ChombuTar &lt;your-address@gmail.com&gt;</li>
                </ul>
                <p className="mt-2 text-[11px] text-black/55">
                  Enable 2-Step Verification in your Google Account, then create an App Password under Security → App passwords.
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={verifyConnection}
                disabled={busy === 'verify' || !status.configured}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black bg-white px-4 text-[11px] font-bold disabled:opacity-40"
              >
                <ShieldCheck size={13} /> {busy === 'verify' ? 'Verifying…' : 'Verify connection'}
              </button>
              <span className="text-[11px] font-medium text-black/50">
                7-day: <strong className="text-emerald-700">{stats.sent}</strong> sent · <strong className="text-red-600">{stats.failed}</strong> failed
              </span>
            </div>
          </section>

          <form onSubmit={handleTestEmail} className="rounded-2xl border border-black/10 bg-white p-4 space-y-3">
            <h3 className="text-[13px] font-black">Send test email</h3>
            <p className="text-[11.5px] text-black/55">
              Confirm Gmail delivers your branded ChombuTar email template and action link cleanly.
            </p>
            <div className="grid gap-2.5 sm:grid-cols-[1fr_120px]">
              <label className="block text-[11.5px] font-bold">
                Recipient email
                <input
                  type="email"
                  required
                  value={testTo}
                  onChange={(e) => setTestTo(e.target.value)}
                  placeholder="you@gmail.com"
                  className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px] font-medium"
                />
              </label>
              <label className="block text-[11.5px] font-bold">
                Welcome role
                <select
                  value={testRole}
                  onChange={(e) => setTestRole(e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-xl border border-black/15 bg-white px-2.5 text-[12px] font-semibold"
                >
                  <option value="talent">Talent</option>
                  <option value="client">Client</option>
                  <option value="dual">Dual</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={Boolean(busy) || !status.configured || !testTo.trim()}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white disabled:opacity-40"
              >
                <Send size={13} /> {busy === 'test' ? 'Sending…' : 'Send SMTP test'}
              </button>
              <button
                type="button"
                onClick={handleOnboardingTestEmail}
                disabled={Boolean(busy) || !status.configured || !testTo.trim()}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-[#0A13E6] bg-[#EEF0FF] px-4 text-[12px] font-bold text-[#0A13E6] disabled:opacity-40"
              >
                <Send size={13} /> {busy === 'onboarding_test' ? 'Sending…' : 'Send onboarding test'}
              </button>
            </div>
          </form>
        </div>
      )}

      <form onSubmit={handleSendBroadcast} className="space-y-4 rounded-2xl border border-black/15 bg-white p-5">
        <div>
          <h3 className="text-[14px] font-black">Send platform update</h3>
          <p className="mt-0.5 text-[11.5px] text-black/55">
            Delivers both an email and an in-app notification to the selected audience. Respects subscriber opt-outs.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[12px] font-bold">
            Email subject
            <input
              type="text"
              required
              maxLength={140}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="New Showroom & Matching features are live"
              className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px] font-medium"
            />
          </label>
          <label className="block text-[12px] font-bold">
            Audience
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-xl border border-black/15 bg-white px-3 text-[12px] font-semibold"
            >
              {Object.entries(AUDIENCE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[12px] font-bold">
            Email headline (optional)
            <input
              type="text"
              maxLength={140}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="Defaults to the subject line"
              className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px] font-medium"
            />
          </label>
          <label className="block text-[12px] font-bold">
            In-app destination link
            <input
              type="text"
              maxLength={200}
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="/showroom"
              className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px] font-medium"
            />
          </label>
        </div>
        <label className="block text-[12px] font-bold">
          Message
          <textarea
            required
            rows={4}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write a clear update for your subscribers…"
            className="mt-1 w-full rounded-xl border border-black/15 p-3 text-[12px] font-medium leading-relaxed"
          />
        </label>
        {confirmBroadcast ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <span className="text-[12px] font-semibold text-amber-900">
              Ready to email <strong>{AUDIENCE_LABELS[audience] || audience}</strong>?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy === 'broadcast'}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0A13E6] px-4 text-[11.5px] font-bold text-white disabled:opacity-40"
              >
                <Send size={13} /> {busy === 'broadcast' ? 'Sending…' : 'Confirm & send'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmBroadcast(false)}
                className="inline-flex h-9 items-center rounded-full border border-black/20 bg-white px-4 text-[11.5px] font-bold text-black/70"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="submit"
            disabled={busy === 'broadcast' || !status?.configured}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-40"
          >
            <Send size={13} /> Send update email
          </button>
        )}
      </form>

      {data?.recentLogs?.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-[13px] font-black">Recent email deliveries</h3>
          <div className="overflow-x-auto rounded-2xl border border-black/10">
            <table className="min-w-[680px] w-full text-left text-[12px]">
              <thead>
                <tr className="bg-[#F7F3EB] text-[10px] font-bold uppercase tracking-widest text-black/50">
                  <th className="px-4 py-2.5">Recipient</th>
                  <th className="px-4 py-2.5">Category</th>
                  <th className="px-4 py-2.5">Subject</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Time</th>
                </tr>
              </thead>
              <tbody>
                {data.recentLogs.map((log) => (
                  <tr key={log.id} className="border-t border-black/10">
                    <td className="px-4 py-2.5 font-medium text-black/70">{log.recipient_masked || '—'}</td>
                    <td className="px-4 py-2.5 capitalize text-black/60">{log.category}</td>
                    <td className="max-w-[240px] truncate px-4 py-2.5 font-semibold text-black/80">{log.subject}</td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold capitalize ${
                        log.status === 'sent'
                          ? 'bg-[#E8FFE6] text-[#0A7A00]'
                          : log.status === 'failed'
                            ? 'bg-red-50 text-red-600'
                            : 'bg-[#F5F3EF] text-black/55'
                      }`}>
                        {log.status}
                      </span>
                      {log.error_message && (
                        <p className="mt-1 max-w-[220px] truncate text-[10px] text-red-600" title={log.error_message}>
                          {log.error_message}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-black/50">{new Date(log.created_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
