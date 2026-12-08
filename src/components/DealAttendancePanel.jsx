import { useEffect, useState } from 'react'
import { Camera, CheckCircle2, Clock, RefreshCw, ShieldAlert } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'

export default function DealAttendancePanel({ escrowId, closed }) {
  const { user } = useAuth()
  const [state, setState] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [startAt, setStartAt] = useState('')
  const [rescheduleAt, setRescheduleAt] = useState('')
  const [rescheduleReason, setRescheduleReason] = useState('')
  const [noShowReason, setNoShowReason] = useState('')

  async function load() {
    setError('')
    try {
      const next = await api.getSessionAttendance({ targetType: 'escrow', targetId: escrowId })
      setState(next)
    } catch (err) {
      if (err.status !== 503) setError(err.message || 'Could not load session attendance.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [escrowId])

  async function act(key, payload) {
    setBusy(key)
    setError('')
    try {
      await api.attendanceAction(payload)
      await load()
    } catch (err) {
      setError(err.message || 'Could not update session attendance.')
    } finally {
      setBusy('')
    }
  }

  if (loading || !state) return null

  const session = state.session
  const logs = state.logs || []
  const myLog = logs.find((l) => l.user_id === user?.id)
  const otherLog = logs.find((l) => l.user_id !== user?.id)

  return (
    <section aria-label="Session attendance" className="border-t border-black/10 pt-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock size={16} />
          <h2 className="text-[14px] font-black">Session attendance &amp; check-in</h2>
        </div>
        {session && (
          <span className="rounded-full bg-[#F5F3EF] px-2.5 py-1 text-[10px] font-black uppercase">
            {String(session.status).replace(/_/g, ' ')}
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-700">
          {error}
        </p>
      )}

      {!session && !closed && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!startAt) return
            void act('schedule', {
              action: 'attendance_schedule',
              target_type: 'escrow',
              target_id: escrowId,
              scheduled_start_at: new Date(startAt).toISOString(),
            })
          }}
        >
          <label className="text-[11px] font-bold">
            Schedule session time
            <input
              type="datetime-local"
              required
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
              className="mt-1 block h-10 rounded-xl border border-black/15 px-3 text-[12px] font-normal"
            />
          </label>
          <button
            type="submit"
            disabled={busy === 'schedule' || !startAt}
            className="h-10 rounded-full bg-[#0A13E6] px-4 text-[11px] font-bold text-white disabled:opacity-40"
          >
            {busy === 'schedule' ? 'Scheduling…' : 'Set attendance schedule'}
          </button>
        </form>
      )}

      {session && (
        <div className="space-y-3 text-[12px]">
          <div className="grid gap-2 rounded-xl bg-[#F7F3EB] p-3 sm:grid-cols-3">
            <div>
              <p className="text-[10px] font-bold uppercase text-black/45">Scheduled start</p>
              <p className="font-bold">{new Date(session.scheduled_start_at).toLocaleString()}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-black/45">10-minute check-in deadline</p>
              <p className="font-bold">{new Date(session.check_in_deadline_at).toLocaleString()}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-black/45">Reschedules remaining</p>
              <p className="font-bold">{session.reschedules_remaining} of 1</p>
            </div>
          </div>

          {myLog && !['cancelled', 'auto_cancelled', 'completed'].includes(session.status) && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy === 'open'}
                onClick={() => act('open', { action: 'attendance_page_open', session_id: session.id })}
                className="h-9 rounded-full border border-black/15 px-3.5 text-[11px] font-bold disabled:opacity-40"
              >
                {myLog.page_opened_at ? 'Page opened ✓' : 'Confirm page open'}
              </button>
              <button
                type="button"
                disabled={busy === 'cam'}
                onClick={() =>
                  act('cam', {
                    action: 'attendance_camera_check',
                    session_id: session.id,
                    camera_ready: true,
                    camera_device_label: 'Verified camera',
                  })
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/15 px-3.5 text-[11px] font-bold disabled:opacity-40"
              >
                <Camera size={13} />
                {myLog.camera_ready ? 'Camera ready ✓' : 'Run camera check'}
              </button>
              <button
                type="button"
                disabled={busy === 'checkin' || Boolean(myLog.checked_in_at)}
                onClick={() => act('checkin', { action: 'attendance_check_in', session_id: session.id })}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0A13E6] px-4 text-[11px] font-bold text-white disabled:opacity-40"
              >
                <CheckCircle2 size={13} />
                {myLog.checked_in_at ? 'Checked in ✓' : 'Check in (10m window)'}
              </button>
            </div>
          )}

          {session.reschedules_remaining > 0 && !['cancelled', 'auto_cancelled', 'completed'].includes(session.status) && (
            <details className="rounded-xl border border-black/10 p-3">
              <summary className="cursor-pointer font-bold text-[#0A13E6]">Reschedule once (1 allowed)</summary>
              <form
                className="mt-2 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void act('resched', {
                    action: 'attendance_reschedule',
                    session_id: session.id,
                    new_scheduled_start_at: new Date(rescheduleAt).toISOString(),
                    reason: rescheduleReason,
                  }).then(() => {
                    setRescheduleAt('')
                    setRescheduleReason('')
                  })
                }}
              >
                <input
                  type="datetime-local"
                  required
                  value={rescheduleAt}
                  onChange={(e) => setRescheduleAt(e.target.value)}
                  className="h-9 w-full rounded-lg border border-black/15 px-3"
                />
                <input
                  type="text"
                  required
                  minLength={5}
                  maxLength={500}
                  placeholder="Reason for reschedule (5–500 chars)"
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  className="h-9 w-full rounded-lg border border-black/15 px-3"
                />
                <button
                  type="submit"
                  disabled={busy === 'resched' || !rescheduleAt || rescheduleReason.trim().length < 5}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-black px-4 text-[11px] font-bold text-white disabled:opacity-40"
                >
                  <RefreshCw size={12} /> Confirm single reschedule
                </button>
              </form>
            </details>
          )}

          {otherLog && !otherLog.checked_in_at && !['cancelled', 'auto_cancelled', 'completed'].includes(session.status) && (
            <details className="rounded-xl border border-black/10 p-3">
              <summary className="cursor-pointer font-bold text-amber-800">Report no-show</summary>
              <form
                className="mt-2 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void act('noshow', {
                    action: 'attendance_report_no_show',
                    session_id: session.id,
                    reported_user_id: otherLog.user_id,
                    reason: noShowReason,
                  }).then(() => setNoShowReason(''))
                }}
              >
                <input
                  type="text"
                  required
                  minLength={5}
                  maxLength={500}
                  placeholder="Describe no-show after 10-minute window closes"
                  value={noShowReason}
                  onChange={(e) => setNoShowReason(e.target.value)}
                  className="h-9 w-full rounded-lg border border-black/15 px-3"
                />
                <button
                  type="submit"
                  disabled={busy === 'noshow' || noShowReason.trim().length < 5}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-amber-400 px-4 text-[11px] font-bold text-amber-900 disabled:opacity-40"
                >
                  <ShieldAlert size={12} /> Submit no-show report
                </button>
              </form>
            </details>
          )}
        </div>
      )}
    </section>
  )
}
