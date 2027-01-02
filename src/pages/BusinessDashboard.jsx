import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  BarChart3,
  Building2,
  CreditCard,
  History,
  Megaphone,
  MessageSquare,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import { businessApi } from '../lib/api.js'

const OBJECTIVES = [
  { id: 'awareness', label: 'Brand awareness' },
  { id: 'booking_drive', label: 'Booking drive' },
  { id: 'sponsorship', label: 'Sponsorship' },
  { id: 'event_promotion', label: 'Event promotion' },
  { id: 'talent_call', label: 'Talent call' },
  { id: 'partnership', label: 'Partnership' },
]

const SURFACES = [
  { id: 'home', label: 'Home' },
  { id: 'showroom', label: 'Showroom' },
  { id: 'bentofield', label: 'Bentofield' },
  { id: 'vibes', label: 'Hits & Vibes' },
  { id: 'matches', label: 'My Matches' },
]

const TABS = [
  { id: 'overview', label: 'Overview', icon: Building2 },
  { id: 'campaigns', label: 'Campaigns & Ads', icon: Megaphone },
  { id: 'discovery', label: 'Talent Discovery', icon: Search },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'billing', label: 'Billing', icon: CreditCard },
  { id: 'profile', label: 'Profile & Branding', icon: Settings2 },
  { id: 'team', label: 'Team & Access', icon: Users },
  { id: 'support', label: 'Comms & Support', icon: MessageSquare },
  { id: 'audit', label: 'Audit Trail', icon: History },
]

const STATUS_STYLE = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  approved: 'bg-blue-50 text-blue-700 border-blue-200',
  under_review: 'bg-amber-50 text-amber-800 border-amber-200',
  draft: 'bg-black/[0.04] text-black/70 border-black/15',
  paused: 'bg-slate-100 text-slate-700 border-slate-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
  completed: 'bg-indigo-50 text-indigo-700 border-indigo-200',
}

function fmtMoney(amount, currency = 'NGN') {
  const num = Number(amount || 0)
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(num)
  } catch {
    return `${currency} ${num.toLocaleString()}`
  }
}

function fmtDate(val) {
  if (!val) return '—'
  const d = new Date(val)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { dateStyle: 'medium' })
}

export default function BusinessDashboard({ mode = null }) {
  const { user } = useAuth()
  const { businessId } = useParams()
  const navigate = useNavigate()
  const isNewMode = mode === 'new' || businessId === 'new'

  const [businesses, setBusinesses] = useState([])
  const [listLoading, setListLoading] = useState(true)
  const [selectedId, setSelectedId] = useState('')
  const [dashboard, setDashboard] = useState(null)
  const [dashLoading, setDashLoading] = useState(false)
  const [tab, setTab] = useState('overview')
  const [showCreateForm, setShowCreateForm] = useState(isNewMode)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // Create business form
  const [newBiz, setNewBiz] = useState({
    business_name: '',
    category: 'Brand / Advertiser',
    description: '',
    website: '',
    contact_email: '',
    country: 'Nigeria',
    location: '',
    logo_url: '',
    cover_url: '',
  })

  // Profile edit form
  const [profileForm, setProfileForm] = useState({
    business_name: '',
    category: '',
    description: '',
    website: '',
    contact_email: '',
    country: 'Nigeria',
    location: '',
    logo_url: '',
    cover_url: '',
  })

  // Campaign create form
  const [campForm, setCampForm] = useState({
    title: '',
    summary: '',
    objective: 'awareness',
    surfaces: ['home'],
    target_location: '',
    target_niche: '',
    target_identity: 'all',
    budget_amount: '0',
    currency: 'NGN',
    start_at: '',
    end_at: '',
    media_url: '',
    cta_label: 'Learn more',
    cta_url: '',
  })

  // Talent discovery
  const [talentQuery, setTalentQuery] = useState('')
  const [talents, setTalents] = useState([])
  const [talentsLoading, setTalentsLoading] = useState(false)

  // Team member form
  const [memberForm, setMemberForm] = useState({ username: '', role: 'manager' })

  // Billing intent form
  const [txForm, setTxForm] = useState({ amount: '', currency: 'NGN', tx_type: 'campaign_funding', campaign_id: '', description: '' })

  // Support message form
  const [msgForm, setMsgForm] = useState({ kind: 'support', subject: '', body: '' })

  const flash = (msg) => {
    setNotice(msg)
    setError('')
    setTimeout(() => setNotice(''), 4500)
  }

  const loadBusinesses = useCallback(async () => {
    setListLoading(true)
    try {
      const data = await businessApi.listMine()
      const list = Array.isArray(data?.businesses) ? data.businesses : []
      setBusinesses(list)
      if (!isNewMode) {
        if (businessId && list.some((b) => b.id === businessId)) {
          setSelectedId(businessId)
        } else if (!selectedId && list[0]?.id) {
          setSelectedId(list[0].id)
        } else if (businessId && !list.some((b) => b.id === businessId)) {
          setSelectedId(businessId)
        }
      }
    } catch (err) {
      setError(err?.message || 'Unable to load your business workspaces.')
    } finally {
      setListLoading(false)
    }
  }, [businessId, isNewMode, selectedId])

  useEffect(() => {
    loadBusinesses()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, isNewMode])

  useEffect(() => {
    setShowCreateForm(isNewMode)
  }, [isNewMode])

  const loadDashboard = useCallback(async (id) => {
    if (!id || id === 'new') return
    setDashLoading(true)
    setError('')
    try {
      const data = await businessApi.getDashboard(id)
      setDashboard(data)
      if (data?.business) {
        const b = data.business
        setProfileForm({
          business_name: b.business_name || '',
          category: b.category || '',
          description: b.description || '',
          website: b.website || '',
          contact_email: b.contact_email || '',
          country: b.country || 'Nigeria',
          location: b.location || '',
          logo_url: b.logo_url || '',
          cover_url: b.cover_url || '',
        })
      }
    } catch (err) {
      setDashboard(null)
      setError(err?.message || 'Unable to open this business workspace.')
    } finally {
      setDashLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedId && !showCreateForm) {
      loadDashboard(selectedId)
    }
  }, [selectedId, showCreateForm, loadDashboard])

  const loadTalents = useCallback(async (id, q = '') => {
    if (!id || id === 'new') return
    setTalentsLoading(true)
    try {
      const data = await businessApi.listTalentDiscovery(id, q)
      setTalents(Array.isArray(data?.talents) ? data.talents : [])
    } catch (err) {
      setError(err?.message || 'Unable to search public talent profiles.')
    } finally {
      setTalentsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab === 'discovery' && selectedId && !showCreateForm) {
      loadTalents(selectedId, talentQuery)
    }
  }, [tab, selectedId, showCreateForm, loadTalents, talentQuery])

  async function handleSelectBusiness(id) {
    setError('')
    setShowCreateForm(false)
    setSelectedId(id)
    businessApi.switchContext(id).catch(() => {})
    navigate(`/business/${id}`, { replace: true })
  }

  async function handleCreateBusiness(e) {
    e.preventDefault()
    if (!newBiz.business_name.trim()) {
      setError('Enter your business or organisation name.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await businessApi.create(newBiz)
      const created = res?.business
      setNewBiz({
        business_name: '',
        category: 'Brand / Advertiser',
        description: '',
        website: '',
        contact_email: '',
        country: 'Nigeria',
        location: '',
        logo_url: '',
        cover_url: '',
      })
      setShowCreateForm(false)
      await loadBusinesses()
      if (created?.id) {
        setSelectedId(created.id)
        navigate(`/business/${created.id}`, { replace: true })
        await loadDashboard(created.id)
      }
      flash('Business workspace created and isolated from your personal profile.')
    } catch (err) {
      setError(err?.message || 'Could not create business account.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveProfile(e) {
    e.preventDefault()
    if (!selectedId) return
    setBusy(true)
    setError('')
    try {
      await businessApi.updateProfile(selectedId, profileForm)
      await loadDashboard(selectedId)
      await loadBusinesses()
      flash('Business profile updated.')
    } catch (err) {
      setError(err?.message || 'Could not update business profile.')
    } finally {
      setBusy(false)
    }
  }

  function toggleSurface(surfaceId) {
    setCampForm((prev) => {
      const has = prev.surfaces.includes(surfaceId)
      const next = has ? prev.surfaces.filter((s) => s !== surfaceId) : [...prev.surfaces, surfaceId]
      return { ...prev, surfaces: next.length ? next : ['home'] }
    })
  }

  async function handleCreateCampaign(e) {
    e.preventDefault()
    if (!selectedId) return
    setBusy(true)
    setError('')
    try {
      await businessApi.createCampaign(selectedId, {
        title: campForm.title,
        summary: campForm.summary,
        objective: campForm.objective,
        surfaces: campForm.surfaces,
        targeting: {
          location: campForm.target_location,
          niche: campForm.target_niche,
          identity: campForm.target_identity,
        },
        budget_amount: Number(campForm.budget_amount || 0),
        currency: campForm.currency,
        start_at: campForm.start_at || null,
        end_at: campForm.end_at || null,
        media_url: campForm.media_url || null,
        cta_label: campForm.cta_label || 'Learn more',
        cta_url: campForm.cta_url || null,
      })
      setCampForm({
        title: '',
        summary: '',
        objective: 'awareness',
        surfaces: ['home'],
        target_location: '',
        target_niche: '',
        target_identity: 'all',
        budget_amount: '0',
        currency: 'NGN',
        start_at: '',
        end_at: '',
        media_url: '',
        cta_label: 'Learn more',
        cta_url: '',
      })
      await loadDashboard(selectedId)
      flash('Campaign draft saved. Submit it for review to enable Sponsored placement.')
    } catch (err) {
      setError(err?.message || 'Could not create campaign.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCampaignStatus(campaignId, statusAction) {
    if (!selectedId) return
    setBusy(true)
    setError('')
    try {
      await businessApi.updateCampaignStatus(selectedId, campaignId, statusAction)
      await loadDashboard(selectedId)
      flash(`Campaign updated (${statusAction.replace('_', ' ')}).`)
    } catch (err) {
      setError(err?.message || 'Unable to update campaign status.')
    } finally {
      setBusy(false)
    }
  }

  async function handleAddMember(e) {
    e.preventDefault()
    if (!selectedId) return
    setBusy(true)
    setError('')
    try {
      await businessApi.addMember(selectedId, memberForm)
      setMemberForm({ username: '', role: 'manager' })
      await loadDashboard(selectedId)
      flash('Team member added with scoped business permissions.')
    } catch (err) {
      setError(err?.message || 'Could not add team member.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdateRole(memberUserId, nextRole) {
    if (!selectedId) return
    setBusy(true)
    setError('')
    try {
      await businessApi.updateMemberRole(selectedId, memberUserId, nextRole)
      await loadDashboard(selectedId)
      flash('Team member role updated.')
    } catch (err) {
      setError(err?.message || 'Could not change role.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRemoveMember(memberUserId) {
    if (!selectedId) return
    setBusy(true)
    setError('')
    try {
      await businessApi.removeMember(selectedId, memberUserId)
      await loadDashboard(selectedId)
      flash('Team member access revoked.')
    } catch (err) {
      setError(err?.message || 'Could not remove team member.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateTransaction(e) {
    e.preventDefault()
    if (!selectedId) return
    setBusy(true)
    setError('')
    try {
      await businessApi.createTransaction(selectedId, {
        amount: Number(txForm.amount),
        currency: txForm.currency,
        tx_type: txForm.tx_type,
        campaign_id: txForm.campaign_id || null,
        description: txForm.description,
      })
      setTxForm({ amount: '', currency: 'NGN', tx_type: 'campaign_funding', campaign_id: '', description: '' })
      await loadDashboard(selectedId)
      flash('Pending transaction intent recorded in this business ledger.')
    } catch (err) {
      setError(err?.message || 'Could not record transaction intent.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateMessage(e) {
    e.preventDefault()
    if (!selectedId) return
    setBusy(true)
    setError('')
    try {
      await businessApi.createMessage(selectedId, msgForm)
      setMsgForm({ kind: 'support', subject: '', body: '' })
      await loadDashboard(selectedId)
      flash('Message logged for this business workspace.')
    } catch (err) {
      setError(err?.message || 'Could not send message.')
    } finally {
      setBusy(false)
    }
  }

  const business = dashboard?.business
  const membership = dashboard?.membership || { role: 'member', permissions: {}, is_admin: false }
  const canManageProfile = Boolean(membership.is_admin || membership.permissions?.manage_profile)
  const canManageCampaigns = Boolean(membership.is_admin || membership.permissions?.manage_campaigns)
  const canManageBilling = Boolean(membership.is_admin || membership.permissions?.manage_billing)
  const canManageTeam = Boolean(membership.is_admin || membership.permissions?.manage_team)
  const isAdmin = Boolean(membership.is_admin || user?.isAdmin)
  const analytics = dashboard?.analytics || {}
  const campaigns = Array.isArray(dashboard?.campaigns) ? dashboard.campaigns : []
  const team = Array.isArray(dashboard?.team) ? dashboard.team : []
  const transactions = Array.isArray(dashboard?.transactions) ? dashboard.transactions : []
  const messages = Array.isArray(dashboard?.messages) ? dashboard.messages : []
  const auditLogs = Array.isArray(dashboard?.audit_logs) ? dashboard.audit_logs : []

  return (
    <main className="mx-auto max-w-[1280px] space-y-5 pb-20">
      {/* Header & Workspace Switcher */}
      <header className="rounded-2xl border border-[#D9DFF9] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[11px] font-black uppercase tracking-wider text-[#0A13E6]">
              Corporate Account Environment
            </p>
            <h1 className="text-[22px] font-black tracking-tight text-[#101735]">
              {showCreateForm ? 'Add Corporate Account' : business?.business_name || 'Corporate Accounts'}
            </h1>
            <p className="max-w-[68ch] text-[12px] text-[#5B6387]">
              Personal subscriber data, Home Cards, and privileges remain strictly separate from corporate records, officer permissions, billing, and labelled advertising campaigns.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {businesses.length > 0 && (
              <select
                aria-label="Switch corporate account"
                value={showCreateForm ? '' : selectedId}
                onChange={(e) => e.target.value && handleSelectBusiness(e.target.value)}
                className="min-h-10 rounded-xl border border-[#D9DFF9] bg-[#F7F3EB] px-3 text-[12px] font-bold text-[#101735]"
              >
                {showCreateForm && <option value="">Select corporate account…</option>}
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.business_name} ({b.member_role})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => {
                setError('')
                setShowCreateForm((v) => !v)
              }}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0A13E6] px-4 text-[12px] font-bold text-white hover:bg-[#0810BF]"
            >
              {showCreateForm ? <X size={15} /> : <Plus size={15} />}
              {showCreateForm ? 'Close form' : 'Add Corporate Account'}
            </button>
          </div>
        </div>
      </header>

      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] font-semibold text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-semibold text-red-700">
          {error}
        </div>
      )}

      {/* Create Corporate Account Form */}
      {(showCreateForm || (!listLoading && businesses.length === 0 && !selectedId)) && (
        <section className="rounded-2xl border border-black/10 bg-white p-5">
          <div className="mb-4 space-y-1">
            <h2 className="text-[16px] font-black text-[#101735]">Create an isolated Corporate Account</h2>
            <p className="text-[12px] text-black/60">
              Each organisation owns its Corporate Profile, campaigns, authorised officers, RBAC, billing history, and audit log. You can manage multiple corporate accounts from one login.
            </p>
          </div>
          <form onSubmit={handleCreateBusiness} className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-[12px] font-bold text-[#101735]">
              Organisation / corporate name *
              <input
                required
                value={newBiz.business_name}
                onChange={(e) => setNewBiz((p) => ({ ...p, business_name: e.target.value }))}
                placeholder="e.g. Lagos Soundworks Ltd"
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <label className="space-y-1 text-[12px] font-bold text-[#101735]">
              Sector / category
              <input
                value={newBiz.category}
                onChange={(e) => setNewBiz((p) => ({ ...p, category: e.target.value }))}
                placeholder="Production, Agency, Label, Event Sponsor"
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <label className="space-y-1 text-[12px] font-bold text-[#101735] sm:col-span-2">
              Description
              <textarea
                rows={2}
                value={newBiz.description}
                onChange={(e) => setNewBiz((p) => ({ ...p, description: e.target.value }))}
                placeholder="What your business promotes, sponsors, or hires talent for."
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <label className="space-y-1 text-[12px] font-bold text-[#101735]">
              Website
              <input
                type="url"
                value={newBiz.website}
                onChange={(e) => setNewBiz((p) => ({ ...p, website: e.target.value }))}
                placeholder="https://example.com"
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <label className="space-y-1 text-[12px] font-bold text-[#101735]">
              Business contact email
              <input
                type="email"
                value={newBiz.contact_email}
                onChange={(e) => setNewBiz((p) => ({ ...p, contact_email: e.target.value }))}
                placeholder="partnerships@company.com"
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <label className="space-y-1 text-[12px] font-bold text-[#101735]">
              Country
              <input
                value={newBiz.country}
                onChange={(e) => setNewBiz((p) => ({ ...p, country: e.target.value }))}
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <label className="space-y-1 text-[12px] font-bold text-[#101735]">
              City / Location
              <input
                value={newBiz.location}
                onChange={(e) => setNewBiz((p) => ({ ...p, location: e.target.value }))}
                placeholder="Lagos"
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <label className="space-y-1 text-[12px] font-bold text-[#101735]">
              Logo URL
              <input
                type="url"
                value={newBiz.logo_url}
                onChange={(e) => setNewBiz((p) => ({ ...p, logo_url: e.target.value }))}
                placeholder="https://…"
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <label className="space-y-1 text-[12px] font-bold text-[#101735]">
              Cover image URL
              <input
                type="url"
                value={newBiz.cover_url}
                onChange={(e) => setNewBiz((p) => ({ ...p, cover_url: e.target.value }))}
                placeholder="https://…"
                className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
              />
            </label>
            <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-xl bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-60"
              >
                {busy ? 'Creating…' : 'Create Business Workspace'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Active Business Dashboard */}
      {!showCreateForm && selectedId && (
        dashLoading ? (
          <div className="rounded-2xl border border-black/10 bg-white p-10 text-center text-[13px] text-black/55">
            Loading business workspace…
          </div>
        ) : business ? (
          <>
            {/* Navigation Tabs */}
            <nav aria-label="Business workspace sections" className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {TABS.map(({ id, label, icon: Icon }) => {
                const active = tab === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-[12px] font-bold transition ${
                      active
                        ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                        : 'border-black/10 bg-white text-[#192142] hover:border-[#0A13E6]/40 hover:text-[#0A13E6]'
                    }`}
                  >
                    <Icon size={14} aria-hidden="true" />
                    {label}
                  </button>
                )
              })}
            </nav>

            {/* OVERVIEW */}
            {tab === 'overview' && (
              <section className="space-y-4">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <div className="rounded-2xl border border-black/10 bg-white p-4">
                    <p className="text-[11px] font-bold text-black/50">Active Campaigns</p>
                    <p className="mt-1 text-[24px] font-black text-[#101735]">{analytics.active_campaigns || 0}</p>
                    <p className="text-[11px] text-black/50">{analytics.total_campaigns || 0} total</p>
                  </div>
                  <div className="rounded-2xl border border-black/10 bg-white p-4">
                    <p className="text-[11px] font-bold text-black/50">Impressions</p>
                    <p className="mt-1 text-[24px] font-black text-[#101735]">{Number(analytics.impressions || 0).toLocaleString()}</p>
                    <p className="text-[11px] text-black/50">CTR {analytics.ctr_percent || 0}%</p>
                  </div>
                  <div className="rounded-2xl border border-black/10 bg-white p-4">
                    <p className="text-[11px] font-bold text-black/50">Clicks / Conversions</p>
                    <p className="mt-1 text-[24px] font-black text-[#101735]">
                      {Number(analytics.clicks || 0).toLocaleString()} / {Number(analytics.conversions || 0).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-black/50">Sponsored engagement</p>
                  </div>
                  <div className="rounded-2xl border border-black/10 bg-white p-4">
                    <p className="text-[11px] font-bold text-black/50">Committed Budget</p>
                    <p className="mt-1 text-[20px] font-black text-[#101735]">{fmtMoney(analytics.budget_committed || 0)}</p>
                    <p className="text-[11px] text-black/50">{team.length} team member{team.length === 1 ? '' : 's'} · Role: {membership.role}</p>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-2xl border border-black/10 bg-white p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-[14px] font-black text-[#101735]">Workspace Status</h2>
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#D9DFF9] bg-[#EEF0FF] px-2.5 py-0.5 text-[11px] font-bold text-[#0A13E6]">
                        <ShieldCheck size={12} /> {business.verification_status}
                      </span>
                    </div>
                    <p className="text-[13px] text-black/70">{business.description || 'Add a business description in Profile & Branding.'}</p>
                    <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-black/60">
                      <span>{business.category}</span>
                      <span>·</span>
                      <span>{[business.location, business.country].filter(Boolean).join(', ') || 'Global'}</span>
                      <span>·</span>
                      <span>Your role: <strong className="text-[#101735]">{membership.role}</strong></span>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button type="button" onClick={() => setTab('campaigns')} className="min-h-9 rounded-xl bg-[#0A13E6] px-3.5 text-[12px] font-bold text-white">
                        Manage Campaigns
                      </button>
                      <button type="button" onClick={() => setTab('discovery')} className="min-h-9 rounded-xl border border-black/15 px-3.5 text-[12px] font-bold text-[#101735]">
                        Discover Talent
                      </button>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-black/10 bg-white p-5 space-y-3">
                    <h2 className="text-[14px] font-black text-[#101735]">Recent Audit Activity</h2>
                    {auditLogs.length === 0 ? (
                      <p className="text-[12px] text-black/55">No activity logged yet.</p>
                    ) : (
                      <ul className="divide-y divide-black/[0.06] text-[12px]">
                        {auditLogs.slice(0, 5).map((l) => (
                          <li key={l.id} className="flex items-center justify-between gap-3 py-2">
                            <div className="min-w-0">
                              <p className="truncate font-bold text-[#101735]">{String(l.action || '').replace(/_/g, ' ')}</p>
                              <p className="truncate text-[11px] text-black/50">by {l.actor_username ? `@${l.actor_username}` : l.actor_name || 'system'}</p>
                            </div>
                            <span className="shrink-0 text-[11px] text-black/45">{fmtDate(l.created_at)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* CAMPAIGNS & ADS */}
            {tab === 'campaigns' && (
              <section className="space-y-4">
                {canManageCampaigns && (
                  <div className="rounded-2xl border border-black/10 bg-white p-5">
                    <h2 className="mb-1 text-[15px] font-black text-[#101735]">Create Sponsored Campaign</h2>
                    <p className="mb-4 text-[12px] text-black/55">
                      Approved active campaigns appear clearly labeled as <strong>Sponsored</strong> on selected surfaces (including Home) and never masquerade as subscriber cards.
                    </p>
                    <form onSubmit={handleCreateCampaign} className="grid gap-3 sm:grid-cols-2">
                      <label className="space-y-1 text-[12px] font-bold">
                        Campaign title *
                        <input
                          required
                          value={campForm.title}
                          onChange={(e) => setCampForm((p) => ({ ...p, title: e.target.value }))}
                          placeholder="Summer Creative Showcase Sponsor"
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <label className="space-y-1 text-[12px] font-bold">
                        Objective
                        <select
                          value={campForm.objective}
                          onChange={(e) => setCampForm((p) => ({ ...p, objective: e.target.value }))}
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        >
                          {OBJECTIVES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1 text-[12px] font-bold sm:col-span-2">
                        Summary
                        <textarea
                          rows={2}
                          value={campForm.summary}
                          onChange={(e) => setCampForm((p) => ({ ...p, summary: e.target.value }))}
                          placeholder="Concise message shown inside Sponsored placement."
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <div className="sm:col-span-2 space-y-1.5">
                        <span className="block text-[12px] font-bold">Target surfaces</span>
                        <div className="flex flex-wrap gap-2">
                          {SURFACES.map((s) => {
                            const active = campForm.surfaces.includes(s.id)
                            return (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => toggleSurface(s.id)}
                                aria-pressed={active}
                                className={`min-h-8 rounded-full border px-3 text-[12px] font-bold ${
                                  active ? 'border-[#0A13E6] bg-[#0A13E6] text-white' : 'border-black/15 bg-white text-black/70'
                                }`}
                              >
                                {s.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                      <label className="space-y-1 text-[12px] font-bold">
                        Target location
                        <input
                          value={campForm.target_location}
                          onChange={(e) => setCampForm((p) => ({ ...p, target_location: e.target.value }))}
                          placeholder="Lagos, Abuja, Global"
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <label className="space-y-1 text-[12px] font-bold">
                        Target niche
                        <input
                          value={campForm.target_niche}
                          onChange={(e) => setCampForm((p) => ({ ...p, target_niche: e.target.value }))}
                          placeholder="Music, Photography, Dance"
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <label className="space-y-1 text-[12px] font-bold">
                        Audience identity
                        <select
                          value={campForm.target_identity}
                          onChange={(e) => setCampForm((p) => ({ ...p, target_identity: e.target.value }))}
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        >
                          <option value="all">All subscribers</option>
                          <option value="talent">Talents</option>
                          <option value="client">Clients</option>
                          <option value="guest">Guests</option>
                        </select>
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <label className="col-span-2 space-y-1 text-[12px] font-bold">
                          Budget
                          <input
                            type="number"
                            min="0"
                            step="100"
                            value={campForm.budget_amount}
                            onChange={(e) => setCampForm((p) => ({ ...p, budget_amount: e.target.value }))}
                            className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                          />
                        </label>
                        <label className="space-y-1 text-[12px] font-bold">
                          Currency
                          <select
                            value={campForm.currency}
                            onChange={(e) => setCampForm((p) => ({ ...p, currency: e.target.value }))}
                            className="w-full rounded-xl border border-black/15 px-2 py-2 text-[13px] font-normal"
                          >
                            <option value="NGN">NGN</option>
                            <option value="USD">USD</option>
                            <option value="GBP">GBP</option>
                            <option value="EUR">EUR</option>
                          </select>
                        </label>
                      </div>
                      <label className="space-y-1 text-[12px] font-bold">
                        Start date
                        <input
                          type="date"
                          value={campForm.start_at}
                          onChange={(e) => setCampForm((p) => ({ ...p, start_at: e.target.value }))}
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <label className="space-y-1 text-[12px] font-bold">
                        End date
                        <input
                          type="date"
                          value={campForm.end_at}
                          onChange={(e) => setCampForm((p) => ({ ...p, end_at: e.target.value }))}
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <label className="space-y-1 text-[12px] font-bold">
                        Media image URL
                        <input
                          type="url"
                          value={campForm.media_url}
                          onChange={(e) => setCampForm((p) => ({ ...p, media_url: e.target.value }))}
                          placeholder="https://…"
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 text-[12px] font-bold">
                          CTA label
                          <input
                            value={campForm.cta_label}
                            onChange={(e) => setCampForm((p) => ({ ...p, cta_label: e.target.value }))}
                            className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                          />
                        </label>
                        <label className="space-y-1 text-[12px] font-bold">
                          CTA URL
                          <input
                            type="url"
                            value={campForm.cta_url}
                            onChange={(e) => setCampForm((p) => ({ ...p, cta_url: e.target.value }))}
                            placeholder="https://…"
                            className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                          />
                        </label>
                      </div>
                      <div className="sm:col-span-2 flex justify-end pt-1">
                        <button type="submit" disabled={busy} className="min-h-10 rounded-xl bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-60">
                          Save Draft Campaign
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                <div className="rounded-2xl border border-black/10 bg-white p-5 space-y-3">
                  <h2 className="text-[15px] font-black text-[#101735]">Campaigns ({campaigns.length})</h2>
                  {campaigns.length === 0 ? (
                    <p className="text-[12px] text-black/55">No campaigns created yet for this business account.</p>
                  ) : (
                    <div className="space-y-3">
                      {campaigns.map((c) => {
                        const surfacesList = Array.isArray(c.surfaces) ? c.surfaces : []
                        return (
                          <article key={c.id} className="rounded-xl border border-black/10 p-4 space-y-2">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-[14px] font-black text-[#101735]">{c.title}</h3>
                                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${STATUS_STYLE[c.status] || STATUS_STYLE.draft}`}>
                                    {String(c.status).replace('_', ' ')}
                                  </span>
                                  <span className="rounded-full border border-black/10 px-2 py-0.5 text-[10px] font-bold text-black/60">
                                    {c.payment_status}
                                  </span>
                                </div>
                                <p className="mt-1 text-[12px] text-black/65">{c.summary || 'No summary provided.'}</p>
                              </div>
                              <div className="text-right text-[12px]">
                                <p className="font-black text-[#101735]">{fmtMoney(c.budget_amount, c.currency)}</p>
                                <p className="text-[11px] text-black/50">Surfaces: {surfacesList.join(', ') || 'home'}</p>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-black/55">
                              <span>
                                Impressions: <strong>{Number(c.impressions || 0)}</strong> · Clicks: <strong>{Number(c.clicks || 0)}</strong> · Conversions: <strong>{Number(c.conversions || 0)}</strong>
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {canManageCampaigns && ['draft', 'rejected'].includes(c.status) && (
                                  <button type="button" onClick={() => handleCampaignStatus(c.id, 'submit')} className="min-h-8 rounded-lg bg-[#0A13E6] px-3 text-[11px] font-bold text-white">
                                    Submit for Review
                                  </button>
                                )}
                                {canManageCampaigns && ['active', 'approved'].includes(c.status) && (
                                  <button type="button" onClick={() => handleCampaignStatus(c.id, 'pause')} className="min-h-8 rounded-lg border border-black/15 px-3 text-[11px] font-bold">
                                    Pause
                                  </button>
                                )}
                                {canManageCampaigns && c.status === 'paused' && (
                                  <button type="button" onClick={() => handleCampaignStatus(c.id, 'resume')} className="min-h-8 rounded-lg border border-[#0A13E6] px-3 text-[11px] font-bold text-[#0A13E6]">
                                    Resume
                                  </button>
                                )}
                                {canManageCampaigns && c.status === 'approved' && (
                                  <button type="button" onClick={() => handleCampaignStatus(c.id, 'activate')} className="min-h-8 rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white">
                                    Activate
                                  </button>
                                )}
                                {isAdmin && c.status === 'under_review' && (
                                  <>
                                    <button type="button" onClick={() => handleCampaignStatus(c.id, 'approve')} className="min-h-8 rounded-lg bg-blue-600 px-3 text-[11px] font-bold text-white">
                                      Admin Approve
                                    </button>
                                    <button type="button" onClick={() => handleCampaignStatus(c.id, 'reject')} className="min-h-8 rounded-lg bg-red-600 px-3 text-[11px] font-bold text-white">
                                      Admin Reject
                                    </button>
                                  </>
                                )}
                                {isAdmin && c.payment_status !== 'paid' && Number(c.budget_amount || 0) > 0 && (
                                  <button type="button" onClick={() => handleCampaignStatus(c.id, 'mark_paid')} className="min-h-8 rounded-lg border border-emerald-600 px-3 text-[11px] font-bold text-emerald-700">
                                    Admin Mark Paid
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* TALENT DISCOVERY */}
            {tab === 'discovery' && (
              <section className="rounded-2xl border border-black/10 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-black text-[#101735]">Authorized Talent Discovery</h2>
                    <p className="text-[12px] text-black/55">Public talent profiles only. Private emails, phone numbers, and wallet details are never exposed.</p>
                  </div>
                  <input
                    type="search"
                    value={talentQuery}
                    onChange={(e) => setTalentQuery(e.target.value)}
                    placeholder="Search name, ^username, location…"
                    className="min-h-10 w-full rounded-xl border border-black/15 px-3 text-[13px] sm:w-72"
                  />
                </div>
                {talentsLoading ? (
                  <p className="text-[12px] text-black/55">Searching talents…</p>
                ) : talents.length === 0 ? (
                  <p className="text-[12px] text-black/55">No public talent profiles matched your search.</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {talents.map((t) => (
                      <Link
                        key={t.id}
                        to={t.profile_path}
                        className="flex items-center gap-3 rounded-xl border border-black/10 p-3 hover:border-[#0A13E6]/40 hover:bg-[#F7F3EB]/50"
                      >
                        <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full bg-[#0A13E6] text-white grid place-items-center text-[13px] font-black">
                          {t.avatar_url ? <img src={t.avatar_url} alt="" className="h-full w-full object-cover" /> : (t.full_name || 'T').slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-bold text-[#101735]">{t.full_name}</p>
                          <p className="truncate text-[11px] italic text-black/55">^{t.username}</p>
                          {(t.headline || t.location) && (
                            <p className="truncate text-[11px] text-black/60">{t.headline || t.location}</p>
                          )}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* ANALYTICS */}
            {tab === 'analytics' && (
              <section className="rounded-2xl border border-black/10 bg-white p-5 space-y-4">
                <h2 className="text-[15px] font-black text-[#101735]">Campaign Analytics</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left text-[12px]">
                    <thead className="border-b border-black/10 text-[11px] uppercase text-black/50">
                      <tr>
                        <th className="py-2 pr-3">Campaign</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Impressions</th>
                        <th className="py-2 pr-3">Clicks</th>
                        <th className="py-2 pr-3">CTR</th>
                        <th className="py-2 pr-3">Conversions</th>
                        <th className="py-2">Budget</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.06]">
                      {campaigns.map((c) => {
                        const imp = Number(c.impressions || 0)
                        const clk = Number(c.clicks || 0)
                        const ctr = imp > 0 ? ((clk / imp) * 100).toFixed(2) : '0.00'
                        return (
                          <tr key={c.id}>
                            <td className="py-2.5 pr-3 font-bold text-[#101735]">{c.title}</td>
                            <td className="py-2.5 pr-3">{String(c.status).replace('_', ' ')}</td>
                            <td className="py-2.5 pr-3">{imp.toLocaleString()}</td>
                            <td className="py-2.5 pr-3">{clk.toLocaleString()}</td>
                            <td className="py-2.5 pr-3">{ctr}%</td>
                            <td className="py-2.5 pr-3">{Number(c.conversions || 0).toLocaleString()}</td>
                            <td className="py-2.5">{fmtMoney(c.budget_amount, c.currency)}</td>
                          </tr>
                        )
                      })}
                      {campaigns.length === 0 && (
                        <tr><td colSpan={7} className="py-6 text-center text-black/50">No campaign metrics yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* BILLING */}
            {tab === 'billing' && (
              <section className="space-y-4">
                {canManageBilling && (
                  <div className="rounded-2xl border border-black/10 bg-white p-5">
                    <h2 className="mb-1 text-[15px] font-black text-[#101735]">Record Funding or Sponsorship Intent</h2>
                    <p className="mb-4 text-[12px] text-black/55">Transactions recorded here stay strictly inside this business ledger and are separate from your personal wallet.</p>
                    <form onSubmit={handleCreateTransaction} className="grid gap-3 sm:grid-cols-2">
                      <label className="space-y-1 text-[12px] font-bold">
                        Amount *
                        <input
                          required
                          type="number"
                          min="1"
                          value={txForm.amount}
                          onChange={(e) => setTxForm((p) => ({ ...p, amount: e.target.value }))}
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <label className="space-y-1 text-[12px] font-bold">
                        Type
                        <select
                          value={txForm.tx_type}
                          onChange={(e) => setTxForm((p) => ({ ...p, tx_type: e.target.value }))}
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        >
                          <option value="campaign_funding">Campaign funding</option>
                          <option value="sponsorship">Sponsorship</option>
                        </select>
                      </label>
                      <label className="space-y-1 text-[12px] font-bold">
                        Currency
                        <select
                          value={txForm.currency}
                          onChange={(e) => setTxForm((p) => ({ ...p, currency: e.target.value }))}
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        >
                          <option value="NGN">NGN</option>
                          <option value="USD">USD</option>
                          <option value="GBP">GBP</option>
                          <option value="EUR">EUR</option>
                        </select>
                      </label>
                      <label className="space-y-1 text-[12px] font-bold">
                        Linked campaign (optional)
                        <select
                          value={txForm.campaign_id}
                          onChange={(e) => setTxForm((p) => ({ ...p, campaign_id: e.target.value }))}
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        >
                          <option value="">None</option>
                          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1 text-[12px] font-bold sm:col-span-2">
                        Description
                        <input
                          value={txForm.description}
                          onChange={(e) => setTxForm((p) => ({ ...p, description: e.target.value }))}
                          placeholder="Invoice note or funding description"
                          className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal"
                        />
                      </label>
                      <div className="sm:col-span-2 flex justify-end">
                        <button type="submit" disabled={busy} className="min-h-10 rounded-xl bg-[#0A13E6] px-5 text-[12px] font-bold text-white">
                          Record Pending Entry
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                <div className="rounded-2xl border border-black/10 bg-white p-5 space-y-3">
                  <h2 className="text-[15px] font-black text-[#101735]">Business Transaction History</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[540px] text-left text-[12px]">
                      <thead className="border-b border-black/10 text-[11px] uppercase text-black/50">
                        <tr>
                          <th className="py-2 pr-3">Reference</th>
                          <th className="py-2 pr-3">Type</th>
                          <th className="py-2 pr-3">Amount</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.06]">
                        {transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="py-2 pr-3 font-mono text-[11px] font-bold">{tx.reference}</td>
                            <td className="py-2 pr-3">{String(tx.tx_type).replace('_', ' ')}</td>
                            <td className="py-2 pr-3 font-bold">{fmtMoney(tx.amount, tx.currency)}</td>
                            <td className="py-2 pr-3">{tx.status}</td>
                            <td className="py-2 text-black/55">{fmtDate(tx.created_at)}</td>
                          </tr>
                        ))}
                        {transactions.length === 0 && (
                          <tr><td colSpan={5} className="py-6 text-center text-black/50">No billing records yet.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            )}

            {/* PROFILE & BRANDING */}
            {tab === 'profile' && (
              <section className="rounded-2xl border border-black/10 bg-white p-5">
                <h2 className="mb-3 text-[15px] font-black text-[#101735]">Business Profile & Branding</h2>
                <form onSubmit={handleSaveProfile} className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-[12px] font-bold">
                    Business name
                    <input
                      disabled={!canManageProfile}
                      value={profileForm.business_name}
                      onChange={(e) => setProfileForm((p) => ({ ...p, business_name: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  <label className="space-y-1 text-[12px] font-bold">
                    Category
                    <input
                      disabled={!canManageProfile}
                      value={profileForm.category}
                      onChange={(e) => setProfileForm((p) => ({ ...p, category: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  <label className="space-y-1 text-[12px] font-bold sm:col-span-2">
                    Description
                    <textarea
                      rows={3}
                      disabled={!canManageProfile}
                      value={profileForm.description}
                      onChange={(e) => setProfileForm((p) => ({ ...p, description: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  <label className="space-y-1 text-[12px] font-bold">
                    Website
                    <input
                      type="url"
                      disabled={!canManageProfile}
                      value={profileForm.website}
                      onChange={(e) => setProfileForm((p) => ({ ...p, website: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  <label className="space-y-1 text-[12px] font-bold">
                    Contact email
                    <input
                      type="email"
                      disabled={!canManageProfile}
                      value={profileForm.contact_email}
                      onChange={(e) => setProfileForm((p) => ({ ...p, contact_email: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  <label className="space-y-1 text-[12px] font-bold">
                    Country
                    <input
                      disabled={!canManageProfile}
                      value={profileForm.country}
                      onChange={(e) => setProfileForm((p) => ({ ...p, country: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  <label className="space-y-1 text-[12px] font-bold">
                    Location
                    <input
                      disabled={!canManageProfile}
                      value={profileForm.location}
                      onChange={(e) => setProfileForm((p) => ({ ...p, location: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  <label className="space-y-1 text-[12px] font-bold">
                    Logo URL
                    <input
                      type="url"
                      disabled={!canManageProfile}
                      value={profileForm.logo_url}
                      onChange={(e) => setProfileForm((p) => ({ ...p, logo_url: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  <label className="space-y-1 text-[12px] font-bold">
                    Cover image URL
                    <input
                      type="url"
                      disabled={!canManageProfile}
                      value={profileForm.cover_url}
                      onChange={(e) => setProfileForm((p) => ({ ...p, cover_url: e.target.value }))}
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px] font-normal disabled:bg-black/[0.03]"
                    />
                  </label>
                  {canManageProfile && (
                    <div className="sm:col-span-2 flex justify-end pt-2">
                      <button type="submit" disabled={busy} className="min-h-10 rounded-xl bg-[#0A13E6] px-5 text-[12px] font-bold text-white">
                        Save Business Profile
                      </button>
                    </div>
                  )}
                </form>
              </section>
            )}

            {/* TEAM & ACCESS (RBAC) */}
            {tab === 'team' && (
              <section className="space-y-4">
                {canManageTeam && (
                  <div className="rounded-2xl border border-black/10 bg-white p-5">
                    <h2 className="mb-1 text-[15px] font-black text-[#101735]">Add Team Member</h2>
                    <p className="mb-3 text-[12px] text-black/55">Permissions are scoped strictly to this business workspace.</p>
                    <form onSubmit={handleAddMember} className="flex flex-wrap gap-2">
                      <input
                        required
                        value={memberForm.username}
                        onChange={(e) => setMemberForm((p) => ({ ...p, username: e.target.value }))}
                        placeholder="Username or email"
                        className="min-h-10 flex-1 rounded-xl border border-black/15 px-3 text-[13px]"
                      />
                      <select
                        value={memberForm.role}
                        onChange={(e) => setMemberForm((p) => ({ ...p, role: e.target.value }))}
                        className="min-h-10 rounded-xl border border-black/15 px-3 text-[13px]"
                      >
                        <option value="admin">Admin</option>
                        <option value="manager">Manager</option>
                        <option value="member">Member</option>
                      </select>
                      <button type="submit" disabled={busy} className="min-h-10 rounded-xl bg-[#0A13E6] px-4 text-[12px] font-bold text-white">
                        Add Member
                      </button>
                    </form>
                  </div>
                )}

                <div className="rounded-2xl border border-black/10 bg-white p-5 space-y-2">
                  <h2 className="text-[15px] font-black text-[#101735]">Team Members ({team.length})</h2>
                  <ul className="divide-y divide-black/[0.06]">
                    {team.map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-bold text-[#101735]">{m.full_name || m.username}</p>
                          <p className="truncate text-[11px] italic text-black/55">@{m.username}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          {m.role === 'owner' || !canManageTeam ? (
                            <span className="rounded-full border border-[#D9DFF9] bg-[#EEF0FF] px-3 py-1 text-[11px] font-bold capitalize text-[#0A13E6]">
                              {m.role}
                            </span>
                          ) : (
                            <>
                              <select
                                aria-label={`Role for ${m.username}`}
                                value={m.role}
                                onChange={(e) => handleUpdateRole(m.user_id, e.target.value)}
                                className="min-h-9 rounded-lg border border-black/15 px-2 text-[12px] font-bold"
                              >
                                <option value="admin">Admin</option>
                                <option value="manager">Manager</option>
                                <option value="member">Member</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => handleRemoveMember(m.user_id)}
                                aria-label={`Remove ${m.username}`}
                                className="grid h-9 w-9 place-items-center rounded-lg border border-red-200 text-red-700 hover:bg-red-50"
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {/* COMMS & SUPPORT */}
            {tab === 'support' && (
              <section className="space-y-4">
                <div className="rounded-2xl border border-black/10 bg-white p-5">
                  <h2 className="mb-3 text-[15px] font-black text-[#101735]">Send Business Support or Communication</h2>
                  <form onSubmit={handleCreateMessage} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <select
                        value={msgForm.kind}
                        onChange={(e) => setMsgForm((p) => ({ ...p, kind: e.target.value }))}
                        className="min-h-10 rounded-xl border border-black/15 px-3 text-[13px]"
                      >
                        <option value="support">Support request</option>
                        <option value="communication">Team note</option>
                      </select>
                      <input
                        required
                        value={msgForm.subject}
                        onChange={(e) => setMsgForm((p) => ({ ...p, subject: e.target.value }))}
                        placeholder="Subject"
                        className="min-h-10 rounded-xl border border-black/15 px-3 text-[13px] sm:col-span-2"
                      />
                    </div>
                    <textarea
                      required
                      rows={3}
                      value={msgForm.body}
                      onChange={(e) => setMsgForm((p) => ({ ...p, body: e.target.value }))}
                      placeholder="Describe your request or note for this business workspace…"
                      className="w-full rounded-xl border border-black/15 px-3 py-2 text-[13px]"
                    />
                    <div className="flex justify-end">
                      <button type="submit" disabled={busy} className="min-h-10 rounded-xl bg-[#0A13E6] px-5 text-[12px] font-bold text-white">
                        Submit Message
                      </button>
                    </div>
                  </form>
                </div>

                <div className="rounded-2xl border border-black/10 bg-white p-5 space-y-3">
                  <h2 className="text-[15px] font-black text-[#101735]">Workspace Messages ({messages.length})</h2>
                  {messages.length === 0 ? (
                    <p className="text-[12px] text-black/55">No messages yet.</p>
                  ) : (
                    <ul className="divide-y divide-black/[0.06]">
                      {messages.map((m) => (
                        <li key={m.id} className="py-3 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[13px] font-bold text-[#101735]">{m.subject}</p>
                            <span className="text-[11px] font-semibold uppercase text-black/45">{m.kind} · {m.status}</span>
                          </div>
                          <p className="text-[12px] text-black/70">{m.body}</p>
                          <p className="text-[11px] text-black/45">{m.sender_username ? `@${m.sender_username}` : 'system'} · {fmtDate(m.created_at)}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            )}

            {/* AUDIT TRAIL */}
            {tab === 'audit' && (
              <section className="rounded-2xl border border-black/10 bg-white p-5 space-y-3">
                <h2 className="text-[15px] font-black text-[#101735]">Attributable Audit Trail</h2>
                {auditLogs.length === 0 ? (
                  <p className="text-[12px] text-black/55">No audit events recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[580px] text-left text-[12px]">
                      <thead className="border-b border-black/10 text-[11px] uppercase text-black/50">
                        <tr>
                          <th className="py-2 pr-3">Action</th>
                          <th className="py-2 pr-3">Actor</th>
                          <th className="py-2 pr-3">Entity</th>
                          <th className="py-2 pr-3">Details</th>
                          <th className="py-2">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.06]">
                        {auditLogs.map((l) => (
                          <tr key={l.id}>
                            <td className="py-2 pr-3 font-bold text-[#101735]">{String(l.action || '').replace(/_/g, ' ')}</td>
                            <td className="py-2 pr-3">{l.actor_username ? `@${l.actor_username}` : l.actor_name || 'system'}</td>
                            <td className="py-2 pr-3 text-black/60">{l.entity_type}</td>
                            <td className="py-2 pr-3 max-w-[260px] truncate text-[11px] text-black/55">
                              {l.details && typeof l.details === 'object' ? Object.entries(l.details).map(([k, v]) => `${k}: ${String(v)}`).join(' · ') : '—'}
                            </td>
                            <td className="py-2 text-black/50">{fmtDate(l.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        ) : null
      )}
    </main>
  )
}
