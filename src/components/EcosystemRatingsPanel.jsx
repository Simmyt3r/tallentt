// Path: src/components/EcosystemRatingsPanel.jsx
// Part IV §13–14: 11-type weighted star rating submission & per-type breakdown display
// with reciprocal confidentiality notice and configurable sample thresholds.
import { useCallback, useEffect, useState } from 'react'
import { Lock, Star } from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import { ENGAGEMENT_TYPE_LABELS, RATING_SCALE_LABELS } from '../../shared/ecosystem.js'

const TYPE_LABELS = ENGAGEMENT_TYPE_LABELS

export default function EcosystemRatingsPanel({ userId = '' }) {
  const [data, setData] = useState(null)
  const [activePending, setActivePending] = useState(null)
  const [roleDirection, setRoleDirection] = useState('')
  const [scores, setScores] = useState({})
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await ecosystemApi.getRatingsSummary(userId)
      setData(res)
    } catch (err) {
      setError(err.message || 'Could not load ratings.')
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  function openRateForm(pending) {
    setActivePending(pending)
    const firstOpt = pending.role_options?.[0]
    setRoleDirection(firstOpt?.key || '')
    setScores(Object.fromEntries((firstOpt?.criteria || []).map((c) => [c.key, 5])))
    setComment('')
    setError('')
    setNotice('')
  }

  async function submit(e) {
    e.preventDefault()
    if (!activePending) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await ecosystemApi.submitRating({
        engagement_record_id: activePending.engagement_record_id,
        role_direction: roleDirection,
        criteria_scores: scores,
        comment,
      })
      setNotice(res.confidentiality || 'Rating submitted.')
      setActivePending(null)
      await load()
    } catch (err) {
      setError(err.message || 'Could not submit rating.')
    } finally {
      setBusy(false)
    }
  }

  const selectedRoleDef = activePending?.role_options?.find((o) => o.key === roleDirection)

  return (
    <section className="space-y-4 rounded-2xl border border-black/15 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[16px] font-black text-black">
          <Star size={17} className="text-[#0A13E6]" /> Engagement Ratings (By Type)
        </h2>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-black/55">
          <Lock size={12} /> Blind reciprocal · {data?.thresholds?.ratingWindowDays || 14}-day window
        </span>
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-[12px] text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3 text-[12px] font-bold text-[#0A13E6]">{notice}</p>}

      {(data?.by_type || []).length === 0 ? (
        <p className="text-[12.5px] text-black/55">
          No revealed engagement ratings yet. Each of the 11 engagement types is calculated and displayed separately — never combined into one universal average.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.by_type.map((item) => (
            <div key={item.engagement_type} className="space-y-1.5 rounded-xl border border-black/10 bg-[#FAFAF8] p-3.5">
              <div className="flex items-center justify-between">
                <p className="text-[13px] font-black text-black">{TYPE_LABELS[item.engagement_type] || item.engagement_type}</p>
                <span className="text-[12px] font-black text-[#0A13E6]">
                  {item.mode === 'count_only' ? `${item.count} rating${item.count === 1 ? '' : 's'}` : `${item.average?.toFixed(2)} ★ (${item.count})`}
                </span>
              </div>
              {item.warning && <p className="text-[10.5px] font-medium text-amber-800">{item.warning}</p>}
            </div>
          ))}
        </div>
      )}

      {(data?.pending_to_rate || []).length > 0 && (
        <div className="space-y-2 border-t border-black/10 pt-3">
          <h3 className="text-[13px] font-black">Pending completed engagements to rate</h3>
          <div className="space-y-2">
            {data.pending_to_rate.map((p) => (
              <div key={p.engagement_record_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 p-3">
                <div>
                  <p className="text-[13px] font-bold">{p.opp_title}</p>
                  <p className="text-[11px] text-black/55">{TYPE_LABELS[p.engagement_type] || p.engagement_type}</p>
                </div>
                <button
                  type="button"
                  onClick={() => openRateForm(p)}
                  className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[11.5px] font-bold text-white"
                >
                  Submit blind rating
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {activePending && selectedRoleDef && (
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-[#0A13E6]/30 bg-[#F8F9FC] p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-black">Rate: {activePending.opp_title}</h3>
            <button type="button" onClick={() => setActivePending(null)} className="text-[12px] font-bold text-black/55">Close</button>
          </div>
          {activePending.role_options.length > 1 && (
            <label className="block text-[12px] font-bold">
              Rating perspective
              <select
                value={roleDirection}
                onChange={(e) => {
                  const next = activePending.role_options.find((o) => o.key === e.target.value)
                  setRoleDirection(e.target.value)
                  setScores(Object.fromEntries((next?.criteria || []).map((c) => [c.key, 5])))
                }}
                className="mt-1 min-h-10 w-full rounded-xl border border-black/15 bg-white px-3 text-[12px]"
              >
                {activePending.role_options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
            </label>
          )}
          <div className="space-y-2.5">
            {selectedRoleDef.criteria.map((c) => (
              <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="font-semibold text-black">
                  {c.label} <span className="text-black/45">({c.weight}%)</span>
                </span>
                <select
                  value={scores[c.key] || 5}
                  onChange={(e) => setScores((s) => ({ ...s, [c.key]: Number(e.target.value) }))}
                  className="min-h-9 rounded-lg border border-black/15 bg-white px-2.5 text-[12px] font-bold"
                >
                  {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n}★ — {RATING_SCALE_LABELS[n]}</option>)}
                </select>
              </div>
            ))}
          </div>
          <textarea
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Constructive, factual feedback (kept hidden until both submit or window closes)…"
            className="w-full rounded-xl border border-black/15 bg-white p-2.5 text-[12px]"
          />
          <button type="submit" disabled={busy} className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-50">
            {busy ? 'Submitting…' : 'Submit confidential rating'}
          </button>
        </form>
      )}
    </section>
  )
}
