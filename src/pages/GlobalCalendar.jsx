// Path: src/pages/GlobalCalendar.jsx
// Part II §6–8 & Part VI §18: One Central Global Programmes & Events Calendar,
// Programme Ownership/Status Management, External Event Discovery, & Organiser Console.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Building2, CalendarDays, Globe2, Plus } from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import {
  CALENDAR_LISTING_TYPES,
  DELIVERY_MODES,
  ECOSYSTEM_ENGAGEMENT_TYPES,
  GEOGRAPHIC_SCOPES,
  PROGRAMME_OWNERSHIP_MODELS,
  PROGRAMME_STATUSES,
} from '../../shared/ecosystem.js'

const SCOPE_LABELS = Object.fromEntries(GEOGRAPHIC_SCOPES.map((g) => [g.key, g.label]))
const STATUS_STYLE = {
  proposed: 'bg-amber-50 text-amber-800 border-amber-200',
  open: 'bg-[#EEF1FF] text-[#0A13E6] border-[#CDD3FF]',
  open_for_registration: 'bg-[#EEF1FF] text-[#0A13E6] border-[#CDD3FF]',
  confirmed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-red-50 text-red-700 border-red-200',
}

export default function GlobalCalendar() {
  const { user } = useAuth()
  const [tab, setTab] = useState('calendar')
  const [events, setEvents] = useState([])
  const [programmes, setProgrammes] = useState([])
  const [myOrganisers, setMyOrganisers] = useState([])
  const [filters, setFilters] = useState({
    geographic_scope: '', country: '', niche: '', engagement_type: '',
    delivery_mode: '', organiser: '', registration_status: '', listing_type: '',
    access_classification: '',
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [eventForm, setEventForm] = useState({
    title: '', description: '', organiser_name: '', geographic_scope: 'global_online',
    country: '', location_label: '', delivery_mode: 'virtual', engagement_type: 'post_challenge',
    starts_at: '', application_deadline: '', external_url: '',
  })
  const [personalForm, setPersonalForm] = useState({
    title: '', description: '', access_classification: 'private', delivery_mode: 'virtual',
    starts_at: '', reminder_minutes: 60,
  })
  const [orgForm, setOrgForm] = useState({ organisation_name: '', organisation_type: 'organisation', contact_email: '', website: '' })
  const [progForm, setProgForm] = useState({
    title: '', description: '', ownership_model: 'chombutar_owned', status: 'proposed',
    geographic_scope: 'national', delivery_mode: 'hybrid', is_paid: false, fee_amount_kobo: 0, pricing_disclosure: '',
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [calRes, progRes] = await Promise.all([
        ecosystemApi.listCalendar(filters),
        ecosystemApi.listProgrammes(),
      ])
      setEvents(calRes.events || [])
      setProgrammes(progRes.programmes || [])
      if (user) {
        const orgRes = await ecosystemApi.getMyOrganisers().catch(() => ({ organisers: [] }))
        setMyOrganisers(orgRes.organisers || [])
      }
    } catch (err) {
      setError(err.message || 'Could not load global calendar.')
    } finally {
      setLoading(false)
    }
  }, [filters, user])

  useEffect(() => { load() }, [load])

  async function submitExternalEvent(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    try {
      await ecosystemApi.addExternalCalendarEvent(eventForm)
      setNotice('Event added to the Global Calendar.')
      setEventForm({ ...eventForm, title: '', description: '', external_url: '' })
      await load()
    } catch (err) {
      setError(err.message || 'Could not add event.')
    }
  }

  async function submitOrganiser(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    try {
      await ecosystemApi.createOrganiser(orgForm)
      setNotice('External Organiser application submitted for ChombuTar approval.')
      setOrgForm({ organisation_name: '', organisation_type: 'organisation', contact_email: '', website: '' })
      await load()
    } catch (err) {
      setError(err.message || 'Could not submit organiser account.')
    }
  }

  async function submitProgramme(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    try {
      await ecosystemApi.createProgramme(progForm)
      setNotice('Programme created and synced to the Global Calendar.')
      setProgForm({ ...progForm, title: '', description: '', pricing_disclosure: '' })
      await load()
    } catch (err) {
      setError(err.message || 'Could not create programme.')
    }
  }

  async function submitPersonalEntry(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    try {
      await ecosystemApi.createPersonalCalendarEntry(personalForm)
      setNotice(`Personal entry saved (${personalForm.access_classification}).`)
      setPersonalForm({ ...personalForm, title: '', description: '' })
      await load()
    } catch (err) {
      setError(err.message || 'Could not save calendar entry.')
    }
  }

  async function moderateEvent(eventId, moderationStatus) {
    setError('')
    setNotice('')
    try {
      await ecosystemApi.moderateCalendarEvent({ event_id: eventId, moderation_status: moderationStatus })
      setNotice(`Event moderation updated to ${moderationStatus}.`)
      await load()
    } catch (err) {
      setError(err.message || 'Could not update moderation status.')
    }
  }

  return (
    <main className="mx-auto max-w-[1060px] space-y-5 pb-16">
      <header className="space-y-2 border-b border-black/10 pb-4">
        <Link to="/desk" className="inline-flex min-h-9 items-center gap-1.5 text-[12px] font-bold text-[#0A13E6] hover:underline">
          <ArrowLeft size={14} /> Back to My Desk
        </Link>
        <h1 className="flex items-center gap-2 text-[24px] font-black tracking-tight sm:text-[28px]">
          <CalendarDays size={24} className="text-[#0A13E6]" /> Global Programmes &amp; Events Calendar
        </h1>
        <p className="max-w-[68ch] text-[13px] text-black/65">
          One central calendar covering Public, Restricted, and Private schedules synced from EOMS and ChombuTar programmes across physical, virtual, and hybrid formats.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {[
          ['calendar', 'Global Calendar', Globe2],
          ['programmes', `Programmes (${programmes.length})`, CalendarDays],
          ['organisers', 'External Organiser Accounts', Building2],
        ].map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-pressed={tab === id}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 text-[12px] font-bold ${
              tab === id ? 'border-[#0A13E6] bg-[#0A13E6] text-white' : 'border-black/15 bg-white hover:border-[#0A13E6]'
            }`}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-[12px] font-semibold text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3 text-[12px] font-bold text-[#0A13E6]">{notice}</p>}

      {tab === 'calendar' && (
        <div className="space-y-4">
          <section aria-label="Calendar filters" className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <select value={filters.geographic_scope} onChange={(e) => setFilters((f) => ({ ...f, geographic_scope: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
              <option value="">All geographic scopes</option>
              {GEOGRAPHIC_SCOPES.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
            </select>
            <select value={filters.delivery_mode} onChange={(e) => setFilters((f) => ({ ...f, delivery_mode: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
              <option value="">All delivery modes</option>
              {DELIVERY_MODES.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
            </select>
            <select value={filters.listing_type} onChange={(e) => setFilters((f) => ({ ...f, listing_type: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
              <option value="">All listing types</option>
              {CALENDAR_LISTING_TYPES.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
            </select>
            <select value={filters.engagement_type} onChange={(e) => setFilters((f) => ({ ...f, engagement_type: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
              <option value="">All engagement types</option>
              {ECOSYSTEM_ENGAGEMENT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
            <input type="search" value={filters.country} onChange={(e) => setFilters((f) => ({ ...f, country: e.target.value }))} placeholder="Country or location…" className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]" />
            <input type="search" value={filters.niche} onChange={(e) => setFilters((f) => ({ ...f, niche: e.target.value }))} placeholder="Niche…" className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]" />
            <input type="search" value={filters.organiser} onChange={(e) => setFilters((f) => ({ ...f, organiser: e.target.value }))} placeholder="Organiser…" className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]" />
            <select value={filters.registration_status} onChange={(e) => setFilters((f) => ({ ...f, registration_status: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
              <option value="">All statuses</option>
              <option value="proposed">Proposed</option>
              <option value="open">Open for Registration</option>
              <option value="confirmed">Confirmed</option>
              <option value="closed">Closed</option>
            </select>
            <select value={filters.access_classification} onChange={(e) => setFilters((f) => ({ ...f, access_classification: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
              <option value="">All access levels</option>
              <option value="public">Public</option>
              <option value="restricted">Restricted</option>
              <option value="private">Private</option>
            </select>
          </section>

          {loading ? (
            <p className="py-8 text-center text-[13px] text-black/50">Loading calendar events…</p>
          ) : events.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-black/20 bg-white p-8 text-center text-[13px] text-black/60">
              No scheduled programmes or events match these filters yet.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {events.map((ev) => (
                <article key={ev.id} className="space-y-2 rounded-2xl border border-black/15 bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                    <span className="text-[#0A13E6]">{ev.listing_type.replace(/_/g, ' ')}</span>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full border border-black/10 bg-[#FAFAF8] px-2 py-0.5 text-[10px] uppercase text-black/70">
                        {ev.access_classification || 'public'}
                      </span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[10px] ${STATUS_STYLE[ev.registration_status] || 'bg-black/5'}`}>
                        {ev.registration_status.replace(/_/g, ' ')}
                      </span>
                    </div>
                  </div>
                  <h2 className="text-[16px] font-black text-black">{ev.title}</h2>
                  <p className="text-[12px] text-black/65">{ev.description}</p>
                  <p className="text-[11px] text-black/55">
                    {ev.organiser_name} · {SCOPE_LABELS[ev.geographic_scope] || ev.geographic_scope} · {ev.delivery_mode}
                    {ev.location_label ? ` · ${ev.location_label}` : ''}
                    {ev.starts_at ? ` · ${new Date(ev.starts_at).toLocaleDateString()} (${ev.time_zone})` : ''}
                  </p>
                  {ev.external_disclaimer && (
                    <p className="rounded-lg bg-amber-50 p-2 text-[10.5px] font-medium text-amber-900">{ev.external_disclaimer}</p>
                  )}
                  {user?.isAdmin && (
                    <div className="flex flex-wrap gap-2 pt-1 border-t border-black/10">
                      <button type="button" onClick={() => moderateEvent(ev.id, 'approved')} className="text-[11px] font-bold text-emerald-700 hover:underline">Approve</button>
                      <button type="button" onClick={() => moderateEvent(ev.id, 'flagged')} className="text-[11px] font-bold text-amber-700 hover:underline">Flag</button>
                      <button type="button" onClick={() => moderateEvent(ev.id, 'hidden')} className="text-[11px] font-bold text-red-700 hover:underline">Hide</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}

          {user && (
            <form onSubmit={submitPersonalEntry} className="space-y-3 rounded-2xl border border-black/15 bg-white p-5">
              <h2 className="flex items-center gap-1.5 text-[15px] font-black"><Plus size={16} /> Add personal or restricted schedule entry</h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input required placeholder="Entry title" value={personalForm.title} onChange={(e) => setPersonalForm((f) => ({ ...f, title: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <select value={personalForm.access_classification} onChange={(e) => setPersonalForm((f) => ({ ...f, access_classification: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
                  <option value="private">Private (only me)</option>
                  <option value="restricted">Restricted (authorised users)</option>
                  <option value="public">Public (requires approval if non-admin)</option>
                </select>
                <input type="datetime-local" value={personalForm.starts_at} onChange={(e) => setPersonalForm((f) => ({ ...f, starts_at: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <select value={personalForm.reminder_minutes} onChange={(e) => setPersonalForm((f) => ({ ...f, reminder_minutes: Number(e.target.value) }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
                  <option value={15}>Reminder: 15 minutes before</option>
                  <option value={60}>Reminder: 1 hour before</option>
                  <option value={1440}>Reminder: 24 hours before</option>
                </select>
              </div>
              <textarea rows={2} placeholder="Schedule notes" value={personalForm.description} onChange={(e) => setPersonalForm((f) => ({ ...f, description: e.target.value }))} className="w-full rounded-xl border border-black/15 p-3 text-[12px]" />
              <button type="submit" className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white">Save schedule entry</button>
            </form>
          )}

          {user && (
            <form onSubmit={submitExternalEvent} className="space-y-3 rounded-2xl border border-black/15 bg-white p-5">
              <h2 className="flex items-center gap-1.5 text-[15px] font-black"><Plus size={16} /> Submit external event to Global Calendar</h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input required placeholder="Event title" value={eventForm.title} onChange={(e) => setEventForm((f) => ({ ...f, title: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <input placeholder="Organiser name" value={eventForm.organiser_name} onChange={(e) => setEventForm((f) => ({ ...f, organiser_name: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <select value={eventForm.geographic_scope} onChange={(e) => setEventForm((f) => ({ ...f, geographic_scope: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
                  {GEOGRAPHIC_SCOPES.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
                </select>
                <select value={eventForm.delivery_mode} onChange={(e) => setEventForm((f) => ({ ...f, delivery_mode: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
                  {DELIVERY_MODES.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                </select>
                <input type="date" value={eventForm.starts_at} onChange={(e) => setEventForm((f) => ({ ...f, starts_at: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <input placeholder="Location / City / Country" value={eventForm.location_label} onChange={(e) => setEventForm((f) => ({ ...f, location_label: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
              </div>
              <textarea rows={2} placeholder="Event description" value={eventForm.description} onChange={(e) => setEventForm((f) => ({ ...f, description: e.target.value }))} className="w-full rounded-xl border border-black/15 p-3 text-[12px]" />
              <button type="submit" className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white">Add to calendar</button>
            </form>
          )}
        </div>
      )}

      {tab === 'programmes' && (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            {programmes.map((p) => (
              <article key={p.id} className="space-y-2 rounded-2xl border border-black/15 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                  <span className="text-[#0A13E6]">{p.ownership_model.replace(/_/g, ' ')}</span>
                  <span className={`rounded-full border px-2.5 py-0.5 text-[10px] ${STATUS_STYLE[p.status] || 'bg-black/5'}`}>
                    {p.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <h2 className="text-[16px] font-black">{p.title}</h2>
                <p className="text-[12px] text-black/65">{p.description}</p>
                {p.status === 'proposed' && (
                  <p className="rounded-lg bg-amber-50 p-2 text-[10.5px] font-semibold text-amber-900">
                    Proposed — feasibility/interest stage only; delivery is not yet confirmed.
                  </p>
                )}
                <p className="text-[11px] text-black/55">
                  {p.is_paid ? `Paid · ${p.fee_currency} ${(Number(p.fee_amount_kobo) / 100).toLocaleString()} — ${p.pricing_disclosure}` : 'Free participation'}
                </p>
              </article>
            ))}
          </div>

          {user?.isAdmin && (
            <form onSubmit={submitProgramme} className="space-y-3 rounded-2xl border border-black/15 bg-white p-5">
              <h2 className="text-[15px] font-black">Create Engagement Programme (Admin)</h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input required placeholder="Programme title" value={progForm.title} onChange={(e) => setProgForm((f) => ({ ...f, title: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <select value={progForm.ownership_model} onChange={(e) => setProgForm((f) => ({ ...f, ownership_model: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
                  {PROGRAMME_OWNERSHIP_MODELS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                </select>
                <select value={progForm.status} onChange={(e) => setProgForm((f) => ({ ...f, status: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
                  {PROGRAMME_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                <select value={progForm.delivery_mode} onChange={(e) => setProgForm((f) => ({ ...f, delivery_mode: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 bg-white px-3 text-[12px]">
                  {DELIVERY_MODES.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                </select>
              </div>
              <textarea rows={2} placeholder="Programme description" value={progForm.description} onChange={(e) => setProgForm((f) => ({ ...f, description: e.target.value }))} className="w-full rounded-xl border border-black/15 p-3 text-[12px]" />
              <label className="flex items-center gap-2 text-[12px] font-semibold">
                <input type="checkbox" checked={progForm.is_paid} onChange={(e) => setProgForm((f) => ({ ...f, is_paid: e.target.checked }))} />
                Paid programme (requires upfront pricing disclosure)
              </label>
              {progForm.is_paid && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <input type="number" min={0} placeholder="Fee (kobo)" value={progForm.fee_amount_kobo} onChange={(e) => setProgForm((f) => ({ ...f, fee_amount_kobo: Number(e.target.value) }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                  <input required placeholder="Pricing & refund disclosure" value={progForm.pricing_disclosure} onChange={(e) => setProgForm((f) => ({ ...f, pricing_disclosure: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                </div>
              )}
              <button type="submit" className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white">Create programme</button>
            </form>
          )}
        </div>
      )}

      {tab === 'organisers' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-black/10 bg-[#FAFAF8] p-4 text-[12.5px] text-black/70">
            External organiser accounts are scoped strictly to authorised programmes and permission domains. Organiser status does not automatically grant permission to issue ChombuTar recognition or awards.
          </div>
          {myOrganisers.length > 0 && (
            <div className="grid gap-3 md:grid-cols-2">
              {myOrganisers.map((org) => (
                <div key={org.id} className="rounded-2xl border border-black/15 bg-white p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[15px] font-black">{org.organisation_name}</h3>
                    <span className="rounded-full bg-black/5 px-2.5 py-0.5 text-[10px] font-bold uppercase">{org.status}</span>
                  </div>
                  <p className="mt-1 text-[11.5px] text-black/60">{org.organisation_type} · {org.contact_email || 'No email'}</p>
                  <p className="mt-1 text-[11px] font-semibold text-[#0A13E6]">
                    Recognition issuance: {org.can_issue_chombutar_recognition ? 'Authorised' : 'Requires separate authorisation'}
                  </p>
                </div>
              ))}
            </div>
          )}
          {user && (
            <form onSubmit={submitOrganiser} className="space-y-3 rounded-2xl border border-black/15 bg-white p-5">
              <h2 className="text-[15px] font-black">Apply for an External Organiser Account</h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input required placeholder="Organisation name" value={orgForm.organisation_name} onChange={(e) => setOrgForm((f) => ({ ...f, organisation_name: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <input placeholder="Type (university, brand, NGO, studio…)" value={orgForm.organisation_type} onChange={(e) => setOrgForm((f) => ({ ...f, organisation_type: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <input type="email" placeholder="Official email" value={orgForm.contact_email} onChange={(e) => setOrgForm((f) => ({ ...f, contact_email: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
                <input type="url" placeholder="Website (optional)" value={orgForm.website} onChange={(e) => setOrgForm((f) => ({ ...f, website: e.target.value }))} className="min-h-10 rounded-xl border border-black/15 px-3 text-[12px]" />
              </div>
              <button type="submit" className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white">Submit organiser application</button>
            </form>
          )}
        </div>
      )}
    </main>
  )
}
