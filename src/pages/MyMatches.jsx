// Path: src/pages/MyMatches.jsx
// Part VII §21–23: Central user-facing destination for ODMS matching results under Explore.
// Displays 5 sections, eligibility separate from match category (NO public percentages),
// explanations, 3-level preferences, distinct actions, and 6 feedback controls.
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Bookmark, CheckCircle2, Flag, RefreshCw, SlidersHorizontal, Sparkles, X,
} from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import {
  ECOSYSTEM_ENGAGEMENT_TYPES,
  ENGAGEMENT_TYPE_LABELS,
  MATCH_CATEGORIES,
  MATCH_FEEDBACK_ACTIONS,
  MY_MATCHES_SECTIONS,
} from '../../shared/ecosystem.js'

const ELIGIBILITY_STYLE = {
  eligible: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  eligibility_not_confirmed: 'bg-amber-50 text-amber-800 border-amber-200',
  not_eligible: 'bg-red-50 text-red-700 border-red-200',
}
const ELIGIBILITY_LABEL = {
  eligible: 'Eligible',
  eligibility_not_confirmed: 'Eligibility not confirmed',
  not_eligible: 'Not eligible',
}
const CATEGORY_STYLE = {
  excellent: 'bg-[#0A13E6] text-white',
  strong: 'bg-[#1D2B8F] text-white',
  relevant: 'bg-[#EEF1FF] text-[#0A13E6]',
  limited: 'bg-black/5 text-black/70',
}
const TYPE_LABELS = ENGAGEMENT_TYPE_LABELS

export default function MyMatches() {
  const [params, setParams] = useSearchParams()
  const initialSection = MY_MATCHES_SECTIONS.some((s) => s.key === params.get('section'))
    ? params.get('section')
    : 'best_matches'

  const [section, setSection] = useState(initialSection)
  const [data, setData] = useState({ sections: {}, counts: {} })
  const [filters, setFilters] = useState({ engagement_type: '', match_category: '', delivery_mode: '', niche: '' })
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [prefs, setPrefs] = useState(null)

  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    setError('')
    try {
      const res = await ecosystemApi.getMyMatches({ ...filters, ...(refresh ? { refresh: '1' } : {}) })
      setData(res)
    } catch (err) {
      setError(err.message || 'Could not load matches.')
    } finally {
      setLoading(false)
    }
  }, [filters])

  useEffect(() => { load(false) }, [load])

  useEffect(() => {
    if (prefsOpen && !prefs) {
      ecosystemApi.getMatchingPreferences()
        .then((r) => setPrefs(r.preferences))
        .catch(() => {})
    }
  }, [prefsOpen, prefs])

  useEffect(() => {
    const currentItems = data.sections?.[section] || []
    currentItems.slice(0, 8).forEach((item) => {
      ecosystemApi.trackMatchEvent({
        event_type: 'presented',
        source_surface: 'my_matches',
        target_surface: item.host_interface || 'showroom',
        opportunity_id: item.opportunity_id,
        recommendation_id: item.recommendation_id || null,
      }).catch(() => {})
    })
  }, [data.sections, section])

  function trackVisit(item, eventType = 'interface_visit', surfaceOverride = null) {
    ecosystemApi.trackMatchEvent({
      event_type: eventType,
      source_surface: 'my_matches',
      target_surface: surfaceOverride || item?.host_interface || 'showroom',
      opportunity_id: item?.opportunity_id || null,
      recommendation_id: item?.recommendation_id || null,
    }).catch(() => {})
  }

  function selectSection(key) {
    setSection(key)
    const next = new URLSearchParams(params)
    next.set('section', key)
    setParams(next, { replace: true })
  }

  async function handleAction(item, action) {
    setBusyId(item.opportunity_id)
    setError('')
    setNotice('')
    try {
      await ecosystemApi.participationAction(action, { opportunity_id: item.opportunity_id })
      trackVisit(item, action === 'apply' ? 'conversion' : 'engagement_action')
      const labels = {
        save: 'Saved to your bookmarks.',
        express_interest: 'Preliminary interest sent (not a formal application).',
        apply: 'Formal application submitted.',
        accept_invitation: 'Invitation accepted — proceed to the next stage.',
        decline_invitation: 'Invitation declined. Your Orbit Score is not affected.',
      }
      setNotice(labels[action] || 'Updated.')
      await load(false)
    } catch (err) {
      setError(err.message || 'Could not complete action.')
    } finally {
      setBusyId('')
    }
  }

  async function handleFeedback(item, action) {
    setBusyId(item.opportunity_id)
    setNotice('')
    try {
      await ecosystemApi.sendMatchFeedback({
        recommendation_id: item.recommendation_id,
        opportunity_id: item.opportunity_id,
        action,
      })
      setNotice(action === 'complaint_inaccurate'
        ? 'Feedback logged for review by our team.'
        : 'Thanks — your match feedback helps refine future recommendations.')
      await load(false)
    } catch (err) {
      setError(err.message || 'Could not submit feedback.')
    } finally {
      setBusyId('')
    }
  }

  async function savePrefs(e) {
    e.preventDefault()
    if (!prefs) return
    setBusyId('prefs')
    setError('')
    try {
      const res = await ecosystemApi.saveMatchingPreferences({
        ...prefs,
        preferred_niches: typeof prefs.preferred_niches === 'string'
          ? prefs.preferred_niches.split(',').map((s) => s.trim()).filter(Boolean)
          : prefs.preferred_niches,
        preferred_skills: typeof prefs.preferred_skills === 'string'
          ? prefs.preferred_skills.split(',').map((s) => s.trim()).filter(Boolean)
          : prefs.preferred_skills,
      })
      setPrefs(res.preferences)
      setPrefsOpen(false)
      setNotice('Matching preferences saved and recommendations refreshed.')
      await load(true)
    } catch (err) {
      setError(err.message || 'Could not save preferences.')
    } finally {
      setBusyId('')
    }
  }

  const items = data.sections?.[section] || []

  return (
    <main className="mx-auto max-w-[1040px] space-y-5 pb-16">
      <header className="space-y-2 border-b border-black/10 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link to="/explore" className="inline-flex min-h-9 items-center gap-1.5 text-[12px] font-bold text-[#0A13E6] hover:underline">
            <ArrowLeft size={14} /> Back to Explore
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPrefsOpen(true)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-black/15 bg-white px-4 text-[12px] font-bold hover:border-[#0A13E6]"
            >
              <SlidersHorizontal size={14} /> Matching preferences
            </button>
            <button
              type="button"
              onClick={() => load(true)}
              disabled={loading}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white disabled:opacity-50"
            >
              <RefreshCw size={14} /> Refresh matches
            </button>
          </div>
        </div>
        <h1 className="flex items-center gap-2 text-[24px] font-black tracking-tight sm:text-[28px]">
          <Sparkles size={22} className="text-[#0A13E6]" /> My Matches
        </h1>
        <p className="max-w-[66ch] text-[13px] text-black/65">
          Personalised recommendations across all 11 engagement types. Jump directly into Showroom, Bentofield, or Hits &amp; Vibes whenever you want to explore the full environment.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {[
            ['/showroom', 'showroom', 'Open Showroom'],
            ['/bento', 'bentofield', 'Open Bentofield'],
            ['/vibes', 'vibes', 'Open Hits & Vibes'],
          ].map(([href, key, label]) => (
            <Link
              key={key}
              to={href}
              onClick={() => trackVisit(null, 'interface_visit', key)}
              className="inline-flex min-h-8 items-center rounded-full border border-black/15 bg-white px-3 text-[11.5px] font-bold text-black/80 hover:border-[#0A13E6] hover:text-[#0A13E6]"
            >
              {label}
            </Link>
          ))}
        </div>
      </header>

      <nav aria-label="My Matches sections" className="flex flex-wrap gap-2">
        {MY_MATCHES_SECTIONS.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => selectSection(s.key)}
            aria-pressed={section === s.key}
            className={`min-h-10 rounded-full border px-4 text-[12px] font-bold transition ${
              section === s.key
                ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                : 'border-black/15 bg-white text-black hover:border-[#0A13E6]'
            }`}
          >
            {s.label} ({data.counts?.[s.key] || 0})
          </button>
        ))}
      </nav>

      {section !== 'invitations' && (
        <section aria-label="Match filters" className="grid grid-cols-1 gap-2 sm:grid-cols-4">
          <select
            value={filters.engagement_type}
            onChange={(e) => setFilters((f) => ({ ...f, engagement_type: e.target.value }))}
            className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px] font-semibold"
          >
            <option value="">All engagement types</option>
            {ECOSYSTEM_ENGAGEMENT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
          <select
            value={filters.match_category}
            onChange={(e) => setFilters((f) => ({ ...f, match_category: e.target.value }))}
            className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px] font-semibold"
          >
            <option value="">All match categories</option>
            {MATCH_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          <select
            value={filters.delivery_mode}
            onChange={(e) => setFilters((f) => ({ ...f, delivery_mode: e.target.value }))}
            className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px] font-semibold"
          >
            <option value="">Any delivery mode</option>
            <option value="physical">Physical</option>
            <option value="virtual">Virtual</option>
            <option value="hybrid">Hybrid</option>
          </select>
          <input
            type="search"
            value={filters.niche}
            onChange={(e) => setFilters((f) => ({ ...f, niche: e.target.value }))}
            placeholder="Filter by niche…"
            className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]"
          />
        </section>
      )}

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-[12px] font-semibold text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3 text-[12px] font-bold text-[#0A13E6]">{notice}</p>}

      {loading ? (
        <p className="py-10 text-center text-[13px] text-black/50">Loading matches…</p>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/20 bg-white p-8 text-center">
          <p className="text-[14px] font-bold text-black">No items in {MY_MATCHES_SECTIONS.find((s) => s.key === section)?.label} yet.</p>
          <p className="mt-1 text-[12px] text-black/60">Update your niches or matching preferences, or explore open opportunities in EOMS.</p>
          <Link to="/opportunities" className="mt-4 inline-flex min-h-10 items-center rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white">
            Browse Opportunities
          </Link>
        </div>
      ) : (
        <div className="grid gap-3.5 md:grid-cols-2">
          {items.map((item) => (
            <article key={item.recommendation_id || item.participation_id} className="flex flex-col justify-between gap-4 rounded-2xl border border-black/15 bg-white p-4">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wide text-[#0A13E6]">
                    {TYPE_LABELS[item.engagement_type] || item.engagement_type}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.is_sponsored && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-900">
                        {item.sponsored_label || 'Sponsored'}
                      </span>
                    )}
                    {item.match_category_label && (
                      <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${CATEGORY_STYLE[item.match_category] || CATEGORY_STYLE.relevant}`}>
                        {item.match_category_label}
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <h2 className="text-[16px] font-black text-black">{item.title}</h2>
                  <p className="mt-0.5 text-[11px] text-black/55">
                    @{item.initiator_username} · {item.delivery_mode} {item.location_label ? `· ${item.location_label}` : ''}
                    {item.closes_at ? ` · Closes ${new Date(item.closes_at).toLocaleDateString()}` : ''}
                  </p>
                </div>

                {item.eligibility_status && (
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${ELIGIBILITY_STYLE[item.eligibility_status] || ''}`}>
                    <CheckCircle2 size={12} /> {ELIGIBILITY_LABEL[item.eligibility_status] || item.eligibility_status}
                  </span>
                )}

                <p className="line-clamp-2 text-[12.5px] text-black/70">{item.description || 'Open details to view full opportunity terms.'}</p>

                {Array.isArray(item.explanation) && item.explanation.length > 0 && (
                  <ul className="space-y-0.5 rounded-xl bg-[#F8F9FC] p-2.5 text-[11px] text-black/70">
                    {item.explanation.map((reason, idx) => (
                      <li key={idx}>• {reason}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2 border-t border-black/10 pt-3">
                <div className="flex flex-wrap gap-2">
                  <Link
                    to={`/opportunities?id=${encodeURIComponent(item.opportunity_id)}`}
                    onClick={() => trackVisit(item, 'click')}
                    className="inline-flex min-h-9 items-center rounded-full border border-black/15 px-3.5 text-[11.5px] font-bold hover:border-[#0A13E6]"
                  >
                    View Details
                  </Link>
                  {item.host_path && (
                    <Link
                      to={item.host_path}
                      onClick={() => trackVisit(item, 'interface_visit', item.host_interface)}
                      className="inline-flex min-h-9 items-center rounded-full border border-[#0A13E6]/25 bg-[#EEF1FF] px-3 text-[11.5px] font-bold text-[#0A13E6] hover:bg-[#0A13E6] hover:text-white transition-colors"
                    >
                      In {item.host_label || 'Showroom'}
                    </Link>
                  )}
                  {section === 'invitations' ? (
                    <>
                      <button
                        type="button"
                        disabled={busyId === item.opportunity_id}
                        onClick={() => handleAction(item, 'accept_invitation')}
                        className="min-h-9 rounded-full bg-[#0A13E6] px-3.5 text-[11.5px] font-bold text-white"
                      >
                        Accept Invitation
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.opportunity_id}
                        onClick={() => handleAction(item, 'decline_invitation')}
                        className="min-h-9 rounded-full border border-red-200 px-3.5 text-[11.5px] font-bold text-red-700"
                      >
                        Decline
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busyId === item.opportunity_id}
                        onClick={() => handleAction(item, 'save')}
                        className="inline-flex min-h-9 items-center gap-1 rounded-full border border-black/15 px-3 text-[11.5px] font-bold hover:border-black"
                      >
                        <Bookmark size={12} /> Save
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.opportunity_id}
                        onClick={() => handleAction(item, 'express_interest')}
                        className="min-h-9 rounded-full border border-[#0A13E6]/40 px-3 text-[11.5px] font-bold text-[#0A13E6]"
                      >
                        Express Interest
                      </button>
                      {item.eligibility_status !== 'not_eligible' && (
                        <button
                          type="button"
                          disabled={busyId === item.opportunity_id || item.participation_status === 'applied'}
                          onClick={() => handleAction(item, 'apply')}
                          className="min-h-9 rounded-full bg-[#0A13E6] px-3.5 text-[11.5px] font-bold text-white disabled:opacity-45"
                        >
                          {item.participation_status === 'applied' ? 'Applied' : 'Apply'}
                        </button>
                      )}
                    </>
                  )}
                </div>

                {section !== 'invitations' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                    <select
                      aria-label="Match feedback"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) handleFeedback(item, e.target.value)
                        e.target.value = ''
                      }}
                      className="rounded-lg border border-black/10 bg-white px-2 py-1 text-[11px] font-semibold text-black/70"
                    >
                      <option value="">Give feedback…</option>
                      {MATCH_FEEDBACK_ACTIONS.map((fb) => (
                        <option key={fb.key} value={fb.key}>{fb.label}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleFeedback(item, 'complaint_inaccurate')}
                      className="inline-flex items-center gap-1 text-black/50 hover:text-red-700"
                    >
                      <Flag size={11} /> Report inaccurate match
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {prefsOpen && prefs && (
        <div role="dialog" aria-modal="true" aria-label="Matching Preferences" className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <form onSubmit={savePrefs} className="w-full max-w-[520px] space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-black">Matching Preferences (Private by Default)</h2>
              <button type="button" onClick={() => setPrefsOpen(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <label className="block text-[12px] font-bold">
              Preferred niches (comma-separated)
              <input
                type="text"
                value={Array.isArray(prefs.preferred_niches) ? prefs.preferred_niches.join(', ') : prefs.preferred_niches || ''}
                onChange={(e) => setPrefs((p) => ({ ...p, preferred_niches: e.target.value }))}
                className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px]"
              />
            </label>
            <label className="block text-[12px] font-bold">
              Preferred skills (comma-separated)
              <input
                type="text"
                value={Array.isArray(prefs.preferred_skills) ? prefs.preferred_skills.join(', ') : prefs.preferred_skills || ''}
                onChange={(e) => setPrefs((p) => ({ ...p, preferred_skills: e.target.value }))}
                className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px]"
              />
            </label>
            <label className="block text-[12px] font-bold">
              Preferred location
              <input
                type="text"
                value={prefs.preferred_location || ''}
                onChange={(e) => setPrefs((p) => ({ ...p, preferred_location: e.target.value }))}
                className="mt-1 min-h-10 w-full rounded-xl border border-black/15 px-3 text-[12px]"
              />
            </label>
            <label className="block text-[12px] font-bold">
              Notification frequency
              <select
                value={prefs.notification_frequency || 'daily_digest'}
                onChange={(e) => setPrefs((p) => ({ ...p, notification_frequency: e.target.value }))}
                className="mt-1 min-h-10 w-full rounded-xl border border-black/15 bg-white px-3 text-[12px]"
              >
                <option value="immediate">Immediate</option>
                <option value="daily_digest">Daily digest</option>
                <option value="weekly_digest">Weekly digest</option>
                <option value="off">Off</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-[12px] font-semibold">
              <input
                type="checkbox"
                checked={Boolean(prefs.recommendations_paused)}
                onChange={(e) => setPrefs((p) => ({ ...p, recommendations_paused: e.target.checked }))}
              />
              Pause personalised recommendations (search stays available)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPrefsOpen(false)} className="min-h-10 rounded-full border border-black/15 px-4 text-[12px] font-bold">
                Cancel
              </button>
              <button type="submit" disabled={busyId === 'prefs'} className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white">
                Save preferences
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  )
}
