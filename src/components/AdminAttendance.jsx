import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'

export default function AdminAttendance() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [silentRule, setSilentRule] = useState('unresolved_pending_policy')

  async function load() {
    setLoading(true)
    setError('')
    try {
      const next = await api.getAdminAttendanceQueue()
      setData(next)
      setSilentRule(next?.policy?.single_attendee_silent_rule || 'unresolved_pending_policy')
    } catch (err) {
      setError(err.message || 'Could not load attendance review queue.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function run(key, payload) {
    setBusy(key)
    setError('')
    try {
      await api.adminAction(payload)
      await load()
    } catch (err) {
      setError(err.message || 'Action failed.')
    } finally {
      setBusy('')
    }
  }

  if (loading && !data) return <div className="p-5 text-[12px] text-black/50">Loading attendance &amp; cancellation queue…</div>

  const policy = data?.policy || {}
  const reports = data?.reports || []

  return (
    <div className="p-4 md:p-5 space-y-5">
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] font-semibold text-red-700">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-[#F7F3EB] p-4">
        <div className="space-y-1 text-[12px]">
          <p className="font-black">Attendance &amp; Cancellation Policy Gate</p>
          <p className="text-black/65">
            Cancellation-fee matrix: <strong>{policy.cancellation_fee_matrix_status || 'pending_resolution'}</strong> ·
            Single-attendee silent rule: <strong>{policy.single_attendee_silent_status || 'pending_resolution'}</strong>
          </p>
          <p className="text-[11px] text-black/55">
            Sponsor refunds and attendance strikes stay blocked until both policies are explicitly resolved.
          </p>
        </div>
        <button
          type="button"
          disabled={busy === 'sweep' || !data?.installed}
          onClick={() => run('sweep', { action: 'attendance_auto_cancel_sweep' })}
          className="h-10 rounded-full border border-black bg-white px-4 text-[11px] font-bold disabled:opacity-40"
        >
          {busy === 'sweep' ? 'Running sweep…' : 'Run 48h both-silent auto-cancel sweep'}
        </button>
      </div>

      {data?.installed && (
        <div className="rounded-2xl border border-black/10 p-4 space-y-3 text-[12px]">
          <p className="font-black">Single-attendee silent rule configuration</p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={silentRule}
              onChange={(e) => setSilentRule(e.target.value)}
              className="h-10 rounded-xl border border-black/20 bg-white px-3 text-[12px]"
            >
              <option value="unresolved_pending_policy">Unresolved (pending owner policy)</option>
              <option value="grace_then_forfeit">Grace window then forfeit</option>
              <option value="no_show_strike_and_refund">Confirmed no-show strike &amp; refund</option>
              <option value="manual_admin_split">Manual admin split</option>
            </select>
            <button
              type="button"
              disabled={busy === 'save-rule'}
              onClick={() => run('save-rule', { action: 'attendance_policy_config', single_attendee_silent_rule: silentRule })}
              className="h-10 rounded-full border border-black/20 px-4 text-[11px] font-bold disabled:opacity-40"
            >
              Save draft rule
            </button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        <h3 className="text-[14px] font-black">No-show reports ({reports.length})</h3>
        {!reports.length && (
          <p className="text-[12px] text-black/50">No attendance no-show reports recorded.</p>
        )}
        {reports.map((r) => (
          <div key={r.id} className="rounded-xl border border-black/15 p-3.5 space-y-2 text-[12px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">
                @{r.reporter_username} reported @{r.reported_username} ({r.target_type})
              </p>
              <span className="rounded-full bg-[#F5F3EF] px-2.5 py-0.5 text-[10px] font-black uppercase">
                {String(r.status).replace(/_/g, ' ')}
              </span>
            </div>
            <p className="text-black/75">{r.reason}</p>
            <p className="text-[11px] text-black/50">
              Page opened: {r.reported_page_opened_at ? new Date(r.reported_page_opened_at).toLocaleString() : 'Never'} ·
              Camera checked: {r.reported_camera_checked_at ? new Date(r.reported_camera_checked_at).toLocaleString() : 'Never'} ·
              Checked in: {r.reported_checked_in_at ? new Date(r.reported_checked_in_at).toLocaleString() : 'No'}
            </p>
            {r.status === 'pending' && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy === `confirm-${r.id}`}
                  onClick={() => run(`confirm-${r.id}`, { action: 'attendance_review_no_show', report_id: r.id, decision: 'confirmed_no_show' })}
                  className="h-9 rounded-full bg-red-600 px-4 text-[11px] font-bold text-white disabled:opacity-40"
                >
                  Confirm no-show
                </button>
                <button
                  type="button"
                  disabled={busy === `dismiss-${r.id}`}
                  onClick={() => run(`dismiss-${r.id}`, { action: 'attendance_review_no_show', report_id: r.id, decision: 'dismissed' })}
                  className="h-9 rounded-full border border-black/20 px-4 text-[11px] font-bold disabled:opacity-40"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
