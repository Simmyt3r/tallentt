// Path: src/pages/Opportunities.jsx
// Part III §10–12 & Part V §17: Central EOMS Opportunity Hub, 11-Type Creation (with
// separate Investment & Partnership branches), Visibility/Channel controls,
// Post-Publication Management Workspace, Linked Engagements, & Blind Ratings.
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Briefcase, Flag, Link2, Plus, ShieldCheck } from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import EcosystemRatingsPanel from '../components/EcosystemRatingsPanel.jsx'
import {
  DELIVERY_MODES,
  ECOSYSTEM_ENGAGEMENT_TYPES,
  ENGAGEMENT_TYPE_LABELS,
  INITIATION_CHANNELS,
  INVOLVEMENT_LEVELS,
  OPPORTUNITY_STATUSES,
  OPPORTUNITY_VISIBILITIES,
  PARTICIPATION_STATUSES,
} from '../../shared/ecosystem.js'

const TYPE_LABELS = ENGAGEMENT_TYPE_LABELS

export default function Opportunities() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const selectedId = params.get('id') || ''

  const [tab, setTab] = useState('browse')
  const [opportunities, setOpportunities] = useState([])
  const [detail, setDetail] = useState(null)
  const [filters, setFilters] = useState({ engagement_type: '', status: '', visibility: '', q: '', mine: '' })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState({
    title: '', engagement_type: 'paid_booking', workflow_branch: 'partnership',
    description: '', objectives: '', visibility: 'public', initiation_channel: 'subscriber_client',
    involvement_level: 'facilitator', delivery_mode: 'hybrid', location_label: '',
    required_niches: '', required_skills: '', closes_at: '', positions_total: 1,
    publish_now: true, linked_source_opportunity_id: '',
  })
  const [statusReason, setStatusReason] = useState('')
  const [coverNote, setCoverNote] = useState('')
  const [reportText, setReportText] = useState('')

  const loadList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await ecosystemApi.listOpportunities(filters)
      setOpportunities(res.opportunities || [])
    } catch (err) {
      setError(err.message || 'Could not load opportunities.')
    } finally {
      setLoading(false)
    }
  }, [filters])

  const loadDetail = useCallback(async (id) => {
    if (!id) { setDetail(null); return }
    try {
      const res = await ecosystemApi.getOpportunityDetail(id)
      setDetail(res)
    } catch (err) {
      setError(err.message || 'Could not open opportunity.')
    }
  }, [])

  useEffect(() => { loadList() }, [loadList])
  useEffect(() => { loadDetail(selectedId) }, [selectedId, loadDetail])

  async function submitCreate(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    try {
      const res = await ecosystemApi.createOpportunity({
        ...form,
        required_niches: form.required_niches.split(',').map((s) => s.trim()).filter(Boolean),
        required_skills: form.required_skills.split(',').map((s) => s.trim()).filter(Boolean),
        linked_source_opportunity_id: form.linked_source_opportunity_id || undefined,
      })
      setNotice(res.conditional_verification_note || 'Opportunity created in EOMS.')
      setTab('browse')
      setParams({ id: res.opportunity.id })
      await loadList()
    } catch (err) {
      setError(err.message || 'Could not create opportunity.')
    }
  }

  async function handleParticipate(action) {
    if (!detail?.opportunity?.id) return
    setError('')
    setNotice('')
    try {
      await ecosystemApi.participationAction(action, { opportunity_id: detail.opportunity.id, cover_note: coverNote })
      setNotice(`Action recorded: ${action.replace(/_/g, ' ')}.`)
      setCoverNote('')
      await loadDetail(detail.opportunity.id)
    } catch (err) {
      setError(err.message || 'Could not complete action.')
    }
  }

  async function changeStatus(nextStatus) {
    if (!detail?.opportunity?.id) return
    setError('')
    setNotice('')
    try {
      await ecosystemApi.updateOpportunityStatus({
        opportunity_id: detail.opportunity.id,
        status: nextStatus,
        reason: statusReason || undefined,
      })
      setNotice(`Opportunity moved to ${nextStatus.replace(/_/g, ' ')}.`)
      setStatusReason('')
      await loadDetail(detail.opportunity.id)
      await loadList()
    } catch (err) {
      setError(err.message || 'Status transition rejected.')
    }
  }

  async function updateParticipantStatus(targetUserId, status) {
    try {
      await ecosystemApi.manageParticipant({ opportunity_id: detail.opportunity.id, user_id: targetUserId, status })
      setNotice(`Participant status updated to ${status.replace(/_/g, ' ')}.`)
      await loadDetail(detail.opportunity.id)
    } catch (err) {
      setError(err.message || 'Could not update participant.')
    }
  }

  async function submitReport(e) {
    e.preventDefault()
    if (!detail?.opportunity?.id) return
    try {
      await ecosystemApi.reportOpportunity({ opportunity_id: detail.opportunity.id, category: 'misleading', details: reportText })
      setNotice('Report submitted for integrity review.')
      setReportText('')
    } catch (err) {
      setError(err.message || 'Could not submit report.')
    }
  }

  return (
    <main className="mx-auto max-w-[1080px] space-y-5 pb-16">
      <header className="space-y-2 border-b border-black/10 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link to="/explore" className="inline-flex min-h-9 items-center gap-1.5 text-[12px] font-bold text-[#0A13E6] hover:underline">
            <ArrowLeft size={14} /> Back to Explore
          </Link>
          <div className="flex items-center gap-2">
            <Link to="/matches" className="inline-flex min-h-9 items-center rounded-full border border-black/15 px-3.5 text-[12px] font-bold hover:border-[#0A13E6]">
              My Matches
            </Link>
            {user && (
              <button
                type="button"
                onClick={() => { setParams({}); setDetail(null); setTab(tab === 'create' ? 'browse' : 'create') }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white"
              >
                <Plus size={14} /> New Opportunity
              </button>
            )}
          </div>
        </div>
        <h1 className="flex items-center gap-2 text-[24px] font-black tracking-tight sm:text-[28px]">
          <Briefcase size={24} className="text-[#0A13E6]" /> Opportunities (EOMS)
        </h1>
        <p className="max-w-[68ch] text-[13px] text-black/65">
          Single authoritative lifecycle system for all 11 engagement types — separating Opportunity, Participation, Agreement, and permanent Engagement Records.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {[
          ['browse', 'Browse Opportunities'],
          ['create', 'Create Opportunity'],
          ['ratings', 'My Ratings & Feedback'],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            disabled={id !== 'browse' && !user}
            onClick={() => { setTab(id); if (id !== 'browse') { setParams({}); setDetail(null) } }}
            aria-pressed={tab === id}
            className={`min-h-10 rounded-full border px-4 text-[12px] font-bold disabled:opacity-45 ${
              tab === id ? 'border-[#0A13E6] bg-[#0A13E6] text-white' : 'border-black/15 bg-white hover:border-[#0A13E6]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-[12px] font-semibold text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3 text-[12px] font-bold text-[#0A13E6]">{notice}</p>}

      {tab === 'ratings' && user && <EcosystemRatingsPanel userId={user.id} />}

      {tab === 'create' && user && (
        <form onSubmit={submitCreate} className="space-y-4 rounded-2xl border border-black/15 bg-white p-5">
          <h2 className="text-[17px] font-black">Create EOMS Opportunity</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <input required placeholder="Opportunity title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12.5px]" />
            <select value={form.engagement_type} onChange={(e) => setForm((f) => ({ ...f, engagement_type: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12.5px]">
              {ECOSYSTEM_ENGAGEMENT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
            {form.engagement_type === 'investment_partnership' && (
              <select value={form.workflow_branch} onChange={(e) => setForm((f) => ({ ...f, workflow_branch: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12.5px]">
                <option value="investment">Investment workflow branch</option>
                <option value="partnership">Partnership workflow branch</option>
              </select>
            )}
            <select value={form.visibility} onChange={(e) => setForm((f) => ({ ...f, visibility: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12.5px]">
              {OPPORTUNITY_VISIBILITIES.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
            </select>
            <select value={form.initiation_channel} onChange={(e) => setForm((f) => ({ ...f, initiation_channel: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12.5px]">
              {INITIATION_CHANNELS.filter((c) => c.key !== 'chombutar' || user?.isAdmin).map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
            <select value={form.involvement_level} onChange={(e) => setForm((f) => ({ ...f, involvement_level: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12.5px]">
              {INVOLVEMENT_LEVELS.map((l) => <option key={l.key} value={l.key}>Involvement: {l.label}</option>)}
            </select>
            <select value={form.delivery_mode} onChange={(e) => setForm((f) => ({ ...f, delivery_mode: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12.5px]">
              {DELIVERY_MODES.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
            </select>
            <input placeholder="Location (optional)" value={form.location_label} onChange={(e) => setForm((f) => ({ ...f, location_label: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12.5px]" />
            <input type="date" value={form.closes_at} onChange={(e) => setForm((f) => ({ ...f, closes_at: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12.5px]" />
            <input placeholder="Required niches (comma-separated)" value={form.required_niches} onChange={(e) => setForm((f) => ({ ...f, required_niches: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12.5px]" />
            <input placeholder="Required skills (comma-separated)" value={form.required_skills} onChange={(e) => setForm((f) => ({ ...f, required_skills: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12.5px]" />
          </div>
          <textarea rows={3} placeholder="Description, deliverables, and terms…" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} className="w-full rounded-xl border border-black/15 p-3 text-[12.5px]" />
          <label className="flex items-center gap-2 text-[12px] font-semibold">
            <input type="checkbox" checked={form.publish_now} onChange={(e) => setForm((f) => ({ ...f, publish_now: e.target.checked }))} />
            Publish immediately (uncheck to save as Draft)
          </label>
          <button type="submit" className="min-h-10 rounded-full bg-[#0A13E6] px-6 text-[12px] font-bold text-white">
            {form.publish_now ? 'Publish opportunity' : 'Save draft'}
          </button>
        </form>
      )}

      {tab === 'browse' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <input type="search" placeholder="Search opportunities…" value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]" />
            <select value={filters.engagement_type} onChange={(e) => setFilters((f) => ({ ...f, engagement_type: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
              <option value="">All 11 types</option>
              {ECOSYSTEM_ENGAGEMENT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
            <select value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
              <option value="">All statuses</option>
              {OPPORTUNITY_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            <label className="flex min-h-10 items-center gap-2 rounded-xl border border-black/15 bg-white px-3 text-[12px] font-semibold">
              <input type="checkbox" checked={filters.mine === '1'} onChange={(e) => setFilters((f) => ({ ...f, mine: e.target.checked ? '1' : '' }))} />
              My opportunities only
            </label>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
            <div className="space-y-3">
              {loading ? (
                <p className="py-8 text-center text-[13px] text-black/50">Loading opportunities…</p>
              ) : opportunities.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-black/20 bg-white p-8 text-center text-[13px] text-black/60">
                  No opportunities found. Publish one across any of the 11 engagement types.
                </p>
              ) : opportunities.map((opp) => (
                <button
                  key={opp.id}
                  type="button"
                  onClick={() => setParams({ id: opp.id })}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    selectedId === opp.id ? 'border-[#0A13E6] bg-[#F7F8FF]' : 'border-black/15 bg-white hover:border-[#0A13E6]/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                    <span className="text-[#0A13E6]">
                      {TYPE_LABELS[opp.engagement_type] || opp.engagement_type}
                      {opp.workflow_branch ? ` (${opp.workflow_branch})` : ''}
                    </span>
                    <span className="rounded-full bg-black/5 px-2.5 py-0.5 text-[10px] uppercase">{opp.status.replace(/_/g, ' ')}</span>
                  </div>
                  <h2 className="mt-1 text-[16px] font-black text-black">{opp.title}</h2>
                  <p className="mt-0.5 line-clamp-2 text-[12px] text-black/65">{opp.description}</p>
                  <p className="mt-1.5 text-[11px] text-black/50">
                    @{opp.initiator_username} · {opp.visibility} · {opp.delivery_mode} · {opp.applicants_count || 0} applicants
                  </p>
                </button>
              ))}
            </div>

            {detail && (
              <aside className="space-y-4 rounded-2xl border border-black/15 bg-white p-4">
                <div>
                  <span className="text-[11px] font-black uppercase text-[#0A13E6]">
                    {TYPE_LABELS[detail.opportunity.engagement_type]} · {detail.opportunity.visibility}
                  </span>
                  <h2 className="mt-1 text-[18px] font-black">{detail.opportunity.title}</h2>
                  <p className="mt-1 text-[12.5px] text-black/70">{detail.opportunity.description}</p>
                  <p className="mt-2 text-[11px] font-semibold text-black/55">
                    Status: {detail.opportunity.status.replace(/_/g, ' ')} · Channel: {detail.opportunity.initiation_channel}
                  </p>
                </div>

                {detail.workflow_steps?.length > 0 && (
                  <div className="rounded-xl bg-[#F8F9FC] p-3">
                    <p className="text-[11px] font-black uppercase text-black/60">Engagement Workflow</p>
                    <ol className="mt-1.5 space-y-1 text-[11px] text-black/75">
                      {detail.workflow_steps.map((step, i) => <li key={i}>{i + 1}. {step}</li>)}
                    </ol>
                  </div>
                )}

                {!detail.can_manage && user && (
                  <div className="space-y-2 border-t border-black/10 pt-3">
                    <textarea rows={2} value={coverNote} onChange={(e) => setCoverNote(e.target.value)} placeholder="Optional application / interest note…" className="w-full rounded-xl border border-black/15 p-2 text-[12px]" />
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => handleParticipate('save')} className="min-h-9 rounded-full border border-black/15 px-3 text-[11.5px] font-bold">Save</button>
                      <button type="button" onClick={() => handleParticipate('express_interest')} className="min-h-9 rounded-full border border-[#0A13E6]/40 px-3 text-[11.5px] font-bold text-[#0A13E6]">Express Interest</button>
                      <button type="button" onClick={() => handleParticipate('apply')} className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[11.5px] font-bold text-white">Apply</button>
                    </div>
                  </div>
                )}

                {detail.can_manage && (
                  <div className="space-y-2.5 border-t border-black/10 pt-3">
                    <p className="flex items-center gap-1.5 text-[12px] font-black"><ShieldCheck size={14} className="text-[#0A13E6]" /> Post-Publication Management</p>
                    <input placeholder="Reason for transition / reopening…" value={statusReason} onChange={(e) => setStatusReason(e.target.value)} className="min-h-9 w-full rounded-xl border border-black/15 px-3 text-[11.5px]" />
                    <div className="flex flex-wrap gap-1.5">
                      {(detail.allowed_next_statuses || []).map((st) => (
                        <button key={st} type="button" onClick={() => changeStatus(st)} className="rounded-full border border-black/15 px-2.5 py-1 text-[10.5px] font-bold hover:border-[#0A13E6]">
                          Move → {st.replace(/_/g, ' ')}
                        </button>
                      ))}
                    </div>
                    {detail.participants?.length > 0 && (
                      <div className="space-y-1.5 pt-2">
                        <p className="text-[11px] font-black uppercase text-black/60">Participants ({detail.participants.length})</p>
                        {detail.participants.map((p) => (
                          <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-black/10 p-2 text-[11px]">
                            <span className="truncate font-bold">@{p.username}</span>
                            <select
                              value={p.status}
                              onChange={(e) => updateParticipantStatus(p.user_id, e.target.value)}
                              className="rounded border border-black/15 bg-white px-1.5 py-0.5 text-[10.5px]"
                            >
                              {PARTICIPATION_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {(detail.linked_from?.length > 0 || detail.linked_to?.length > 0) && (
                  <div className="border-t border-black/10 pt-3 text-[11px]">
                    <p className="flex items-center gap-1 font-black"><Link2 size={12} /> Linked Engagements</p>
                    {[...(detail.linked_from || []), ...(detail.linked_to || [])].map((l) => (
                      <Link key={l.id} to={`/opportunities?id=${l.id}`} className="mt-1 block font-semibold text-[#0A13E6] hover:underline">
                        {l.relationship_label}: {l.title}
                      </Link>
                    ))}
                  </div>
                )}

                {user && !detail.can_manage && (
                  <form onSubmit={submitReport} className="space-y-1.5 border-t border-black/10 pt-3">
                    <label className="flex items-center gap-1 text-[11px] font-bold text-black/60"><Flag size={11} /> Report fraudulent / misleading listing</label>
                    <input value={reportText} onChange={(e) => setReportText(e.target.value)} placeholder="Describe concern (min 10 chars)…" className="min-h-9 w-full rounded-lg border border-black/15 px-2.5 text-[11px]" />
                    <button type="submit" className="rounded-full border border-red-200 px-3 py-1 text-[10.5px] font-bold text-red-700">Report</button>
                  </form>
                )}
              </aside>
            )}
          </div>
        </div>
      )}
    </main>
  )
}
