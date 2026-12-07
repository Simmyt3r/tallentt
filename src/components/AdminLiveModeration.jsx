import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Clock, Flag, ShieldCheck } from 'lucide-react'
import { api } from '../lib/api.js'

const ESCALATION_LABELS = {
  warning: '1st warning (formal warning + notice)',
  inquire_24h: '2nd warning (24-hour Inquire restriction)',
  live_7d: '3rd confirmed pattern (7-day Live restriction)',
}

function formatDeadline(dueAt, hoursRemaining, isOverdue) {
  if (!dueAt) return 'Within 48h SLA'
  if (isOverdue) return 'Overdue (48h SLA exceeded)'
  const hrs = Math.max(0, Math.round(Number(hoursRemaining || 0)))
  return `${hrs}h remaining (48h SLA)`
}

export default function AdminLiveModeration() {
  const [data, setData] = useState({ installed: true, reports: [], appeals: [], counts: { pending_reports: 0, pending_appeals: 0, overdue_appeals: 0 } })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notes, setNotes] = useState({})
  const [busy, setBusy] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const next = await api.getAdminLiveModerationQueue()
      setData(next)
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load Live moderation queue.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  async function decideReport(report, decision) {
    if (busy) return
    if (
      decision === 'confirm' &&
      !window.confirm(`Confirm this report and apply "${report.next_escalation?.label || 'moderation action'}" to @${report.reported_username}?`)
    ) {
      return
    }
    setBusy(`report:${report.id}`)
    setError('')
    try {
      await api.resolveAdminLiveReport(report.id, decision, notes[`report:${report.id}`] || '')
      await refresh()
    } catch (err) {
      setError(err.message || 'Could not resolve Live report.')
    } finally {
      setBusy('')
    }
  }

  async function decideAppeal(appeal, decision) {
    if (busy) return
    setBusy(`appeal:${appeal.id}`)
    setError('')
    try {
      await api.resolveAdminLiveAppeal(appeal.id, decision, notes[`appeal:${appeal.id}`] || '')
      await refresh()
    } catch (err) {
      setError(err.message || 'Could not resolve moderation appeal.')
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="p-4 md:p-5 space-y-6" aria-label="Live Moderation and Appeals">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-[16px] font-black">
            <ShieldCheck size={18} /> Live moderation &amp; 48h appeals
          </h3>
          <p className="mt-1 text-[12px] text-black/55">
            Confirmed reports escalate progressively: 1st warning, 2nd warning with 24-hour Inquire restriction, 3rd confirmed pattern with 7-day Live restriction. Appeals must be reviewed within 48 hours.
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="h-10 rounded-full border border-black px-4 text-[11px] font-black disabled:opacity-50"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {!data.installed && (
        <div role="status" className="rounded-[16px] border border-amber-200 bg-amber-50 p-4 text-[12px] font-semibold text-amber-900">
          Apply the <b>live-moderation-2026-12</b> migration in Admin → Database Migrations to activate Live moderation &amp; appeals.
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] font-semibold text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-[14px] border border-black/10 bg-[#F7F3EB] p-3">
          <p className="text-[10px] font-bold uppercase text-black/45">Pending reports</p>
          <p className="text-[20px] font-black mt-1">{data.counts?.pending_reports || 0}</p>
        </div>
        <div className="rounded-[14px] border border-black/10 bg-[#F7F3EB] p-3">
          <p className="text-[10px] font-bold uppercase text-black/45">Pending appeals</p>
          <p className="text-[20px] font-black mt-1">{data.counts?.pending_appeals || 0}</p>
        </div>
        <div className="rounded-[14px] border border-black/10 bg-[#F7F3EB] p-3">
          <p className="text-[10px] font-bold uppercase text-black/45">Overdue (&gt;48h)</p>
          <p className={`text-[20px] font-black mt-1 ${(data.counts?.overdue_appeals || 0) > 0 ? 'text-red-600' : ''}`}>
            {data.counts?.overdue_appeals || 0}
          </p>
        </div>
      </div>

      <div className="space-y-3">
        <h4 className="text-[14px] font-black flex items-center gap-2">
          <Flag size={15} /> Pending Live reports ({data.reports?.length || 0})
        </h4>
        {!loading && !(data.reports || []).length && (
          <p className="rounded-[16px] border border-dashed border-black/15 p-6 text-center text-[12px] text-black/50">
            No pending Live reports.
          </p>
        )}
        <div className="space-y-3">
          {(data.reports || []).map((report) => (
            <article key={report.id} className="rounded-[18px] border border-black/15 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <p className="text-[13px] font-black">
                    {report.stream_title || 'Live Session'} · <span className="text-[#0A13E6]">@{report.reported_username}</span>
                  </p>
                  <p className="text-[11px] font-semibold text-black/55">
                    Reported by @{report.reporter_username} · Reason: <span className="capitalize">{String(report.reason || '').replace(/_/g, ' ')}</span> · Prior active strikes: {report.current_strikes || 0}
                  </p>
                  {report.details && <p className="text-[12px] text-black/75 break-words">{report.details}</p>}
                  <a
                    href={`/live/stage/${report.stream_id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block text-[11px] font-bold text-[#0A13E6] underline"
                  >
                    Inspect Live room
                  </a>
                </div>
                <span className="shrink-0 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[10.5px] font-bold text-amber-900">
                  Next: {report.next_escalation?.label || 'Warning'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  maxLength={300}
                  value={notes[`report:${report.id}`] || ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [`report:${report.id}`]: e.target.value }))}
                  placeholder="Optional admin decision note…"
                  className="h-10 min-w-0 flex-1 rounded-xl border border-black/20 px-3 text-[12px] outline-none focus:border-black"
                />
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => decideReport(report, 'dismiss')}
                  className="h-10 rounded-xl border border-black px-3.5 text-[11.5px] font-bold disabled:opacity-40"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => decideReport(report, 'confirm')}
                  className="h-10 rounded-xl bg-red-700 px-3.5 text-[11.5px] font-bold text-white disabled:opacity-40"
                >
                  Confirm &amp; Escalate
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>

      <div className="space-y-3 border-t border-black/10 pt-4">
        <h4 className="text-[14px] font-black flex items-center gap-2">
          <Clock size={15} /> Moderation appeals — 48h review SLA ({data.appeals?.length || 0})
        </h4>
        {!loading && !(data.appeals || []).length && (
          <p className="rounded-[16px] border border-dashed border-black/15 p-6 text-center text-[12px] text-black/50">
            No pending moderation appeals.
          </p>
        )}
        <div className="space-y-3">
          {(data.appeals || []).map((appeal) => (
            <article key={appeal.id} className="rounded-[18px] border border-black/15 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <p className="text-[13px] font-black">
                    @{appeal.username} · {ESCALATION_LABELS[appeal.action_type] || appeal.action_type}
                  </p>
                  <p className="text-[11px] font-medium text-black/55">
                    Action reason: {appeal.action_reason || 'Live policy violation'}
                  </p>
                  <p className="rounded-xl bg-[#F7F3EB] p-3 text-[12px] text-black/80 break-words">
                    {appeal.explanation}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[10.5px] font-bold shrink-0 ${
                    appeal.is_overdue ? 'bg-red-100 text-red-700' : 'bg-blue-50 text-[#0A13E6]'
                  }`}
                >
                  {appeal.is_overdue && <AlertTriangle size={12} />}
                  {formatDeadline(appeal.due_at, appeal.hours_remaining, appeal.is_overdue)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  maxLength={300}
                  value={notes[`appeal:${appeal.id}`] || ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [`appeal:${appeal.id}`]: e.target.value }))}
                  placeholder="Optional appeal resolution note…"
                  className="h-10 min-w-0 flex-1 rounded-xl border border-black/20 px-3 text-[12px] outline-none focus:border-black"
                />
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => decideAppeal(appeal, 'deny')}
                  className="h-10 rounded-xl border border-black px-3.5 text-[11.5px] font-bold disabled:opacity-40"
                >
                  Deny appeal
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => decideAppeal(appeal, 'approve')}
                  className="h-10 rounded-xl bg-emerald-700 px-3.5 text-[11.5px] font-bold text-white disabled:opacity-40"
                >
                  Approve &amp; lift strike
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}
