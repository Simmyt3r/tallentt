import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Mail, ShieldCheck } from 'lucide-react'
import { api } from '../lib/api.js'

const EMAIL_OPTIONS = [
  ['deals', 'Bookings & Deals', 'Applications, accept/decline updates, offers, and delivery notices.', false],
  ['payments', 'Payments & Wallet', 'Escrow funding, payouts, wallet top-ups, and withdrawals.', true],
  ['messages', 'Messages & Calls', 'New message alerts when you are away from ChombuTar.', false],
  ['associates', 'Associates', 'Connection requests and responses from your network.', false],
  ['updates', 'Platform Updates', 'Announcements, feature updates, and community news.', false],
]

export default function EmailNotificationSettings() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState('')
  const [config, setConfig] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.getEmailConfig()
      setConfig(data)
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load email notification settings.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function updatePref(key, value) {
    if (!config?.preferences) return
    const prev = config.preferences
    const next = { ...prev, [key]: value }
    setConfig((cur) => ({ ...cur, preferences: next }))
    setSaving(key)
    setError('')
    setNotice('')
    try {
      const result = await api.updateEmailPreferences({ [key]: value })
      setConfig((cur) => ({ ...cur, preferences: result.preferences }))
      setNotice('Email preferences saved.')
    } catch (err) {
      setConfig((cur) => ({ ...cur, preferences: prev }))
      setError(err.message || 'Could not save email preferences.')
    } finally {
      setSaving('')
    }
  }

  const prefs = config?.preferences
  const serverReady = config?.configured === true

  return (
    <section className="mb-6 border-t border-black/10 pt-5" aria-label="Email notification settings">
      <div className="border-b border-black/10 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] border border-[#0A13E6]/15 bg-[#EEF0FF] text-[#0A13E6]">
              <Mail size={19} />
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-black">Email notifications &amp; updates</h2>
              {!loading && config?.email && (
                <p className="mt-0.5 truncate text-[12px] text-black/55">
                  Sending to <span className="font-semibold text-black/80">{config.email}</span>
                </p>
              )}
            </div>
          </div>

          {!loading && prefs && (
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-[12px] font-bold">
              <span>{prefs.enabled ? 'Enabled' : 'Paused'}</span>
              <input
                type="checkbox"
                checked={Boolean(prefs.enabled)}
                disabled={saving === 'enabled'}
                onChange={(e) => updatePref('enabled', e.target.checked)}
                className="h-5 w-5 accent-[#0A13E6]"
              />
            </label>
          )}
        </div>

        {!loading && (
          <div className="mt-3 flex flex-wrap gap-2 text-[10.5px] font-bold">
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${serverReady ? 'bg-emerald-50 text-emerald-700' : 'bg-[#F5F3EF] text-black/55'}`}>
              <CheckCircle2 size={13} />
              {serverReady ? 'Gmail SMTP active' : 'SMTP not configured on server yet'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F3EF] px-2.5 py-1 text-black/55">
              <ShieldCheck size={13} /> Critical payment &amp; escrow alerts stay protected
            </span>
          </div>
        )}

        {!loading && !serverReady && !error && (
          <p className="mt-3 rounded-[12px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
            Email delivery will start automatically once your administrator configures Gmail SMTP credentials on the server.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-[12px] border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="mt-3 text-[11.5px] font-bold text-[#0A13E6]">
            {notice}
          </p>
        )}
      </div>

      {prefs && (
        <div className="divide-y divide-black/10">
          {EMAIL_OPTIONS.map(([key, label, description, required]) => (
            <label key={key} className="flex items-start gap-3 py-3.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-black">{label}</span>
                <span className="mt-0.5 block text-[11px] text-black/50">{description}</span>
                {required && <span className="mt-0.5 block text-[10px] font-bold text-[#0A13E6]">Always on</span>}
              </span>
              <input
                type="checkbox"
                checked={required || Boolean(prefs[key])}
                disabled={required || !prefs.enabled || saving === key}
                onChange={(e) => updatePref(key, e.target.checked)}
                className="mt-1 h-4 w-4 shrink-0 accent-[#0A13E6]"
              />
            </label>
          ))}

          <div className="space-y-2 py-4">
            <label htmlFor="email-digest-mode" className="block text-[12px] font-black">
              Daily summary digest
            </label>
            <p className="text-[11px] text-black/50">
              One combined morning email with unread Showroom, Orbit, Vibes, and opportunity updates.
            </p>
            <select
              id="email-digest-mode"
              value={prefs.digest_mode || 'daily'}
              disabled={!prefs.enabled || saving === 'digest_mode'}
              onChange={(e) => updatePref('digest_mode', e.target.value)}
              className="min-h-11 w-full rounded-xl border border-black/20 bg-white px-3 text-[12px] font-semibold disabled:opacity-50"
            >
              <option value="daily">Daily digest</option>
              <option value="off">Off</option>
            </select>
          </div>
        </div>
      )}
    </section>
  )
}
