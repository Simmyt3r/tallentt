// Path: src/components/EcosystemNotificationSettings.jsx
// Part VII §25: Unified ODMS/EOMS notification controls (time zone, quiet hours,
// email/push/critical-only SMS, 5 categories, and deadline reminder offsets).
import { useEffect, useState } from 'react'
import { BellRing } from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import {
  DEADLINE_REMINDER_OFFSETS,
  NOTIFICATION_FREQUENCIES,
  ODMS_NOTIFICATION_CATEGORIES,
} from '../../shared/ecosystem.js'

export default function EcosystemNotificationSettings() {
  const [settings, setSettings] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    ecosystemApi.getNotificationSettings()
      .then((res) => setSettings(res.settings))
      .catch(() => {})
  }, [])

  if (!settings) return null

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const res = await ecosystemApi.saveNotificationSettings(settings)
      setSettings(res.settings)
      setNotice('Unified matching and deadline notification settings saved.')
    } catch (err) {
      setError(err.message || 'Could not save settings.')
    } finally {
      setBusy(false)
    }
  }

  function toggleOffset(key) {
    const cur = Array.isArray(settings.deadline_offsets) ? settings.deadline_offsets : []
    const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
    setSettings((s) => ({ ...s, deadline_offsets: next }))
  }

  return (
    <form onSubmit={save} className="mt-6 space-y-4 rounded-2xl border border-black/15 bg-white p-4">
      <div className="flex items-center gap-2">
        <BellRing size={16} className="text-[#0A13E6]" />
        <h2 className="text-[14px] font-black">Matches, Invitations &amp; Deadline Alerts</h2>
      </div>
      {error && <p role="alert" className="text-[12px] text-red-700">{error}</p>}
      {notice && <p role="status" className="text-[12px] font-bold text-[#0A13E6]">{notice}</p>}

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-[12px] font-bold">
          Time zone
          <input
            value={settings.time_zone || 'Africa/Lagos'}
            onChange={(e) => setSettings((s) => ({ ...s, time_zone: e.target.value }))}
            className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px]"
          />
        </label>
        <label className="text-[12px] font-bold">
          Quiet hours start
          <input
            type="time"
            value={settings.quiet_hours_start || '22:00'}
            onChange={(e) => setSettings((s) => ({ ...s, quiet_hours_start: e.target.value }))}
            className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px]"
          />
        </label>
        <label className="text-[12px] font-bold">
          Quiet hours end
          <input
            type="time"
            value={settings.quiet_hours_end || '07:00'}
            onChange={(e) => setSettings((s) => ({ ...s, quiet_hours_end: e.target.value }))}
            className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px]"
          />
        </label>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-[12px] font-semibold">
          <input type="checkbox" checked={settings.quiet_hours_enabled !== false} onChange={(e) => setSettings((s) => ({ ...s, quiet_hours_enabled: e.target.checked }))} />
          Respect quiet hours
        </label>
        <label className="flex items-center gap-2 text-[12px] font-semibold">
          <input type="checkbox" checked={settings.channel_email !== false} onChange={(e) => setSettings((s) => ({ ...s, channel_email: e.target.checked }))} />
          Email notifications
        </label>
        <label className="flex items-center gap-2 text-[12px] font-semibold">
          <input type="checkbox" checked={settings.channel_push !== false} onChange={(e) => setSettings((s) => ({ ...s, channel_push: e.target.checked }))} />
          Push notifications
        </label>
        <label className="flex items-center gap-2 text-[12px] font-semibold">
          <input type="checkbox" checked={Boolean(settings.channel_sms_critical_only)} onChange={(e) => setSettings((s) => ({ ...s, channel_sms_critical_only: e.target.checked }))} />
          SMS for exceptional critical alerts only
        </label>
      </div>

      <div className="space-y-2 border-t border-black/10 pt-3">
        <p className="text-[12px] font-black">Frequency by category</p>
        {ODMS_NOTIFICATION_CATEGORIES.map((cat) => (
          <div key={cat.key} className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="font-semibold">{cat.label}</span>
            <select
              value={settings.categories?.[cat.key] || 'daily_digest'}
              onChange={(e) => setSettings((s) => ({ ...s, categories: { ...(s.categories || {}), [cat.key]: e.target.value } }))}
              className="min-h-9 rounded-lg border border-black/15 bg-white px-2.5 text-[11.5px]"
            >
              {NOTIFICATION_FREQUENCIES.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
          </div>
        ))}
      </div>

      <div className="space-y-2 border-t border-black/10 pt-3">
        <p className="text-[12px] font-black">Deadline reminders (stopped automatically once you act)</p>
        <div className="flex flex-wrap gap-3 text-[12px]">
          {DEADLINE_REMINDER_OFFSETS.map((o) => (
            <label key={o.key} className="flex items-center gap-1.5 font-semibold">
              <input
                type="checkbox"
                checked={(settings.deadline_offsets || []).includes(o.key)}
                onChange={() => toggleOffset(o.key)}
              />
              {o.label}
            </label>
          ))}
        </div>
      </div>

      <button type="submit" disabled={busy} className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-50">
        {busy ? 'Saving…' : 'Save alert settings'}
      </button>
    </form>
  )
}
