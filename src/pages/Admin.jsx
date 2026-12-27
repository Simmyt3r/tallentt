// Path: src/pages/Admin.jsx
import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  BadgeCheck,
  BellRing,
  Briefcase,
  CircleDollarSign,
  ClipboardList,
  Copy,
  FileText,
  Flag,
  Gavel,
  Handshake,
  KeyRound,
  Database,
  LayoutDashboard,
  Mail,
  RefreshCw,
  Save,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react'
import { api } from '../lib/api.js'
import { isWalletCredit, walletSign, walletTypeLabel } from '../../shared/walletTransaction.js'
import { commercialStatusForDeal, paymentStatusForDeal, workStatusForDeal } from '../../shared/dealWorkStatus.js'
import AdminDisputes from '../components/AdminDisputes.jsx'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import AdminMigrations from '../components/AdminMigrations.jsx'
import AdminBilling from '../components/AdminBilling.jsx'
import AdminWorkPassSigning from '../components/AdminWorkPassSigning.jsx'
import AdminOrbitAndHatReview from '../components/AdminOrbitAndHatReview.jsx'
import AdminUserErasure, {AdminUserMediaCleanup} from '../components/AdminUserErasure.jsx'
import AdminShowroomReports from '../components/AdminShowroomReports.jsx'
import AdminShowroomGallery from '../components/AdminShowroomGallery.jsx'
import AdminVibesVideoReview from '../components/AdminVibesVideoReview.jsx'
import AdminFinanceLedger from '../components/AdminFinanceLedger.jsx'
import AdminAdvertising from '../components/AdminAdvertising.jsx'
import AdminShowroomConfig from '../components/AdminShowroomConfig.jsx'
import AdminLiveModeration from '../components/AdminLiveModeration.jsx'
import AdminAttendance from '../components/AdminAttendance.jsx'
import AdminMonetization from '../components/AdminMonetization.jsx'
import AdminEcosystemIntelligence from '../components/AdminEcosystemIntelligence.jsx'
import AdminEmailSetup from '../components/AdminEmailSetup.jsx'
import UserIdentity from '../components/UserIdentity'
import { identityFromHat, identityFromRow, resolveIdentity } from '../lib/profile.js'

const SECTIONS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'intelligence', label: 'Intelligence & Governance', icon: Activity },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'deals', label: 'Deals & Escrow', icon: Handshake },
  { id: 'finance', label: 'Finance', icon: Wallet },
  { id: 'monetization', label: 'Monetization', icon: CircleDollarSign },
  { id: 'advertising', label: 'Advertising Review', icon: Activity },
  { id: 'billing', label: 'Membership & Verification', icon: BadgeCheck },
  { id: 'disputes', label: 'Disputes', icon: Gavel },
  { id: 'attendance', label: 'Attendance', icon: ClipboardList },
  { id: 'live-moderation', label: 'Live Moderation', icon: Flag },
  { id: 'hats', label: 'Hats', icon: Briefcase },
  { id: 'orbit', label: 'Orbit & Hat Review', icon: ShieldCheck },
  { id: 'applications', label: 'Applications', icon: ClipboardList },
  { id: 'showroom', label: 'Showroom Reports', icon: Flag },
  { id: 'showroom-gallery', label: 'Showcase Moderation', icon: ShieldCheck },
  { id: 'vibes-videos', label: 'Vibes Reports & Media', icon: ShieldCheck },
  { id: 'showroom-config', label: 'Showroom Settings', icon: ShieldCheck },
  { id: 'push', label: 'Push Setup', icon: BellRing },
  { id: 'email', label: 'Email & Updates', icon: Mail },
  { id: 'migrations', label: 'Database Migrations', icon: Database },
  { id: 'work-pass', label: 'Work Pass Security', icon: KeyRound },
  { id: 'audit', label: 'Audit Log', icon: FileText },
]

const SEARCHABLE_TABS = new Set(['users', 'deals', 'finance', 'hats', 'applications', 'audit'])

const STATUS_STYLE = {
  active: 'bg-[#E8FFE6] text-[#0A7A00]',
  inactive: 'bg-red-50 text-red-600',
  pending: 'bg-[#FFF6DB] text-[#8A6D00]',
  success: 'bg-[#E8FFE6] text-[#0A7A00]',
  accepted: 'bg-[#E8FFE6] text-[#0A7A00]',
  secured: 'bg-[#E8FFE6] text-[#0A7A00]',
  released: 'bg-[#EDEBFF] text-[#3B2FD9]',
  refunded: 'bg-[#FFF6DB] text-[#8A6D00]',
  rejected: 'bg-red-50 text-red-600',
  failed: 'bg-red-50 text-red-600',
  cancelled: 'bg-red-50 text-red-600',
  withdrawn: 'bg-[#F5F3EF] text-black/50',
  not_funded: 'bg-[#FFF6DB] text-[#8A6D00]',
  awaiting_start: 'bg-[#FFF6DB] text-[#8A6D00]',
  in_progress: 'bg-blue-50 text-blue-700',
  submitted: 'bg-violet-50 text-violet-700',
  revision_requested: 'bg-orange-50 text-orange-700',
  awaiting_completion: 'bg-cyan-50 text-cyan-700',
  disputed: 'bg-red-50 text-red-700',
  completed: 'bg-[#E8FFE6] text-[#0A7A00]',
  negotiating: 'bg-[#FFF6DB] text-[#8A6D00]',
  pending_acceptance: 'bg-[#FFF6DB] text-[#8A6D00]',
  sealed: 'bg-[#EEF0FF] text-[#0A13E6]',
  funded_sealed: 'bg-[#E8FFE6] text-[#0A7A00]',
  settled: 'bg-[#EDEBFF] text-[#3B2FD9]',
  checkout_pending: 'bg-[#FFF6DB] text-[#8A6D00]',
  awaiting_funding: 'bg-[#FFF6DB] text-[#8A6D00]',
}

function fmtMoney(n) {
  if (n == null) return '₦0'
  const abs = Math.abs(Number(n || 0))
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(abs)
  } catch {
    return `₦${abs.toLocaleString()}`
  }
}

function fmtDate(value) {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleString()
  } catch {
    return '—'
  }
}

function cleanLabel(value) {
  return String(value || '—').replace(/_/g, ' ')
}

function shortId(value) {
  if (!value) return '—'
  return String(value).slice(0, 8)
}

function searchable(value) {
  if (value == null) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export default function Admin() {
  const [dashboard, setDashboard] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [tab, setTab] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('tab')
    return SECTIONS.some((item) => item.id === requested) ? requested : 'overview'
  })
  const [query, setQuery] = useState('')

  async function load() {
    setError('')
    setLoading(true)
    try {
      const data = await api.getAdminDashboard()
      setDashboard(data)
    } catch (err) {
      setError(err.message || 'Failed to load admin dashboard.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    params.set('tab', tab)
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`)
    setQuery('')
  }, [tab])

  const lists = dashboard?.lists || {}
  const metrics = dashboard?.metrics || {}

  const filtered = useMemo(() => {
    const key = {
      users: 'users',
      deals: 'escrows',
      finance: 'walletTransactions',
      hats: 'hats',
      applications: 'applications',
      audit: 'auditLogs',
    }[tab]
    const source = key ? lists[key] || [] : []
    const needle = query.trim().toLowerCase()
    if (!needle) return source
    return source.filter((item) =>
      Object.values(item).some((value) => searchable(value).toLowerCase().includes(needle)),
    )
  }, [lists, query, tab])

  async function runAction(key, payload, message) {
    if (message && !confirm(message)) return
    setBusy(key)
    try {
      await api.adminAction(payload)
      await load()
    } catch (err) {
      alert(err.message || 'Admin action failed.')
    } finally {
      setBusy('')
    }
  }

  if (loading && !dashboard) {
    return <><CompactPageHeader title="Admin Command Center" icon={ShieldCheck}/><p className="text-center text-black/40 py-16 text-[13px] font-medium">Loading admin command center…</p></>
  }

  const activeSection = SECTIONS.find((item) => item.id === tab) || SECTIONS[0]

  return (
    <div className="space-y-4 pb-8">
      <CompactPageHeader title="Admin Command Center" icon={ShieldCheck}
        searchValue={SEARCHABLE_TABS.has(tab) ? query : undefined}
        onSearchChange={SEARCHABLE_TABS.has(tab) ? setQuery : undefined}
        searchPlaceholder={SEARCHABLE_TABS.has(tab) ? `Search ${activeSection.label.toLowerCase()}…` : 'Search ChombuTar…'}
        searchLabel={SEARCHABLE_TABS.has(tab) ? `Search ${activeSection.label.toLowerCase()}` : 'Search ChombuTar'}/>
      <div className="flex justify-end">
        <button type="button" onClick={load} disabled={loading}
          className="inline-flex h-9 items-center gap-2 rounded-full border border-black/20 bg-white px-3.5 text-[11px] font-bold disabled:opacity-50">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-[14px] border-[1.5px] border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-red-700">
          {error}
        </div>
      )}

      <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-4">
        <aside className="mb-4 lg:mb-0">
          {/* Eleven horizontally-scrolling tabs hide destinations on a phone.
              Use a clear native picker on mobile and keep the desktop rail. */}
          <div className="lg:hidden space-y-1.5">
            <label htmlFor="admin-section-picker" className="block text-[12px] font-bold text-black/70">
              Admin section
            </label>
            <select
              id="admin-section-picker"
              value={tab}
              onChange={(event) => setTab(event.target.value)}
              className="ct-filter-select h-12 w-full max-w-none text-[14px]"
            >
              {SECTIONS.map((item) => <option key={item.id} value={item.id}>
                {item.label}{item.id === 'disputes' && Number(metrics.open_disputes) > 0 ? ` (${metrics.open_disputes} open)` : ''}
              </option>)}
            </select>
          </div>
          <nav className="hidden lg:sticky lg:top-4 lg:flex lg:flex-col gap-2" aria-label="Admin sections">
            {SECTIONS.map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              const badge =
                item.id === 'disputes'
                  ? metrics.open_disputes
                  : item.id === 'finance'
                    ? metrics.pending_withdrawals
                    : item.id === 'live-moderation'
                      ? Number(metrics.pending_live_reports || 0) + Number(metrics.pending_live_appeals || 0)
                      : null
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className="ct-filter-tab min-w-fit lg:w-full h-11 px-3.5 text-[12px] justify-start"
                >
                  <Icon size={15} />
                  <span className="whitespace-nowrap">{item.label}</span>
                  {Number(badge) > 0 && (
                    <span className={`ml-auto min-w-5 h-5 px-1.5 rounded-full grid place-items-center text-[9px] font-bold ${
                      active ? 'bg-white text-[#0A13E6]' : 'bg-red-50 text-red-600'
                    }`}>
                      {badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </aside>

        <main className="min-w-0 space-y-4">
          {tab === 'overview' ? (
            <OverviewPanel dashboard={dashboard} setTab={setTab} />
          ) : (
            <section className="bg-white rounded-[20px] border-[1.5px] border-black overflow-hidden">
              <div className="p-3.5 md:p-4 border-b border-black/10 flex flex-col md:flex-row gap-3 md:items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold tracking-widest uppercase text-black/35">Operations</p>
                  <h2 className="text-[17px] font-bold tracking-tight mt-0.5">{activeSection.label}</h2>
                </div>

              </div>

              {tab === 'users' && <>
                <AdminUserMediaCleanup />
                <UsersTable rows={filtered} adminId={dashboard?.admin?.id} onDeleted={load} />
              </>}
              {tab === 'deals' && <EscrowsTable rows={filtered} busy={busy} runAction={runAction} />}
              {tab === 'billing' && <AdminBilling />}
              {tab === 'monetization' && <AdminMonetization />}
              {tab === 'advertising' && <AdminAdvertising />}
              {tab === 'finance' && <>
                <AdminFinanceLedger/>
                <div className="border-t border-black/10 p-4">
                  <h3 className="text-[14px] font-black">Subscriber wallet transaction audit</h3>
                  <p className="mb-3 text-[11px] text-black/50">Wallet credits and debits are not company profit. This table is for liability reconciliation.</p>
                </div>
                <WalletTable rows={filtered} busy={busy} runAction={runAction} />
              </>}
              {tab === 'disputes' && <AdminDisputes />}
              {tab === 'attendance' && <AdminAttendance />}
              {tab === 'live-moderation' && <AdminLiveModeration />}
              {tab === 'hats' && <HatsTable rows={filtered} busy={busy} runAction={runAction} />}
              {tab === 'applications' && <ApplicationsTable rows={filtered} busy={busy} runAction={runAction} />}
              {tab === 'showroom' && <AdminShowroomReports />}
              {tab === 'showroom-gallery' && <AdminShowroomGallery />}
              {tab === 'vibes-videos' && <AdminVibesVideoReview />}
              {tab === 'orbit' && <AdminOrbitAndHatReview />}
              {tab === 'showroom-config' && <AdminShowroomConfig />}
              {tab === 'push' && <PushSetupPanel />}
              {tab === 'email' && <AdminEmailSetup />}
              {tab === 'migrations' && <AdminMigrations /> }
              {tab === 'work-pass' && <AdminWorkPassSigning /> }
              {tab === 'intelligence' && <AdminEcosystemIntelligence /> }
              {tab === 'audit' && <AuditTable rows={filtered} />}
            </section>
          )}
        </main>
      </div>
    </div>
  )
}

function PushSetupPanel() {
  const [config, setConfig] = useState(null)
  const [subject, setSubject] = useState('https://chombutar.vercel.app/')
  const [privateKeyOnce, setPrivateKeyOnce] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')

  async function loadPushConfig() {
    setLoading(true)
    setError('')
    try {
      const data = await api.getAdminPushConfig()
      setConfig(data)
      setSubject(data.subject || 'https://chombutar.vercel.app/')
    } catch (err) {
      setError(err.message || 'Could not load push configuration.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPushConfig()
  }, [])

  async function copyValue(value, key) {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(key)
      setTimeout(() => setCopied(''), 1600)
    } catch {
      setError('Copy failed. Select the value manually.')
    }
  }

  async function generateKeys() {
    if (config?.configured && !confirm('Replace the current VAPID key pair? Existing browser subscriptions may need to subscribe again.')) return
    setBusy('generate')
    setError('')
    try {
      const data = await api.generateAdminVapid(subject)
      setConfig(data)
      setSubject(data.subject)
      setPrivateKeyOnce(data.privateKey || '')
    } catch (err) {
      setError(err.message || 'Could not generate VAPID keys.')
    } finally {
      setBusy('')
    }
  }

  async function saveSubject() {
    setBusy('subject')
    setError('')
    try {
      const data = await api.updateAdminVapidSubject(subject)
      setConfig(data)
      setSubject(data.subject)
    } catch (err) {
      setError(err.message || 'Could not update the VAPID subject.')
    } finally {
      setBusy('')
    }
  }

  if (loading) {
    return <div className="p-5 text-[12px] font-medium text-black/45">Loading Push Setup…</div>
  }

  return (
    <div className="p-4 md:p-5 space-y-4">
      <div className="rounded-[18px] border border-[#0A13E6]/15 bg-[#EEF0FF] p-4">
        <div className="flex gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-white text-[#0A13E6] border border-[#0A13E6]/15">
            <BellRing size={18} />
          </span>
          <div>
            <h3 className="text-[14px] font-bold">Web Push configuration</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-black/55">
              Generate and manage ChombuTar's VAPID keys here. No terminal, local tools or Vercel environment editing is required.
              Push tables are created automatically when this section is used.
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-[12px] font-semibold text-red-700">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10.5px] font-bold ${
          config?.configured ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
        }`}>
          <span className={`h-2 w-2 rounded-full ${config?.configured ? 'bg-emerald-500' : 'bg-amber-400'}`} />
          {config?.configured ? 'Push configured' : 'Push not configured'}
        </span>
        {config?.source && (
          <span className="rounded-full bg-[#F7F3EB] px-3 py-1.5 text-[10.5px] font-bold text-black/50">
            Source: {config.source === 'database' ? 'Admin Dashboard' : 'Environment'}
          </span>
        )}
      </div>

      <div className="grid gap-4">
        <div>
          <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-widest text-black/40">VAPID_PUBLIC_KEY</label>
          <div className="flex gap-2">
            <input
              readOnly
              value={config?.publicKey || ''}
              placeholder="Generate keys to create the public key"
              className="h-11 min-w-0 flex-1 rounded-[13px] border-[1.5px] border-black/10 bg-[#F7F3EB] px-3 text-[11px] font-mono outline-none"
            />
            <button type="button" disabled={!config?.publicKey} onClick={() => copyValue(config.publicKey, 'public')} className="h-11 rounded-[13px] border-[1.5px] border-black bg-white px-3 text-[11px] font-bold disabled:opacity-35">
              <span className="inline-flex items-center gap-1.5"><Copy size={14} />{copied === 'public' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-widest text-black/40">VAPID_PRIVATE_KEY</label>
          {privateKeyOnce ? (
            <div className="rounded-[15px] border border-amber-300 bg-amber-50 p-3">
              <p className="mb-2 text-[10.5px] font-bold text-amber-900">
                Newly generated private key. This is the only time the Admin API reveals it. ChombuTar has already stored an encrypted copy.
              </p>
              <div className="flex gap-2">
                <input readOnly value={privateKeyOnce} className="h-11 min-w-0 flex-1 rounded-[12px] border border-amber-300 bg-white px-3 text-[11px] font-mono outline-none" />
                <button type="button" onClick={() => copyValue(privateKeyOnce, 'private')} className="h-11 rounded-[12px] border-[1.5px] border-black bg-white px-3 text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1.5"><Copy size={14} />{copied === 'private' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="h-11 rounded-[13px] border-[1.5px] border-black/10 bg-[#F7F3EB] px-3 flex items-center gap-2 text-[11px] font-semibold text-black/50">
              <KeyRound size={14} />
              {config?.privateKeyConfigured ? 'Configured and encrypted ••••••••••••••••' : 'Not configured'}
            </div>
          )}
        </div>

        <div>
          <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-widest text-black/40">VAPID_SUBJECT</label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="https://chombutar.vercel.app/"
              className="h-11 min-w-0 flex-1 rounded-[13px] border-[1.5px] border-black/15 bg-white px-3 text-[12px] outline-none focus:border-black/40"
            />
            <button
              type="button"
              onClick={saveSubject}
              disabled={!config?.configured || busy === 'subject' || subject === config?.subject}
              className="h-11 rounded-[13px] border-[1.5px] border-black bg-white px-4 text-[11px] font-bold disabled:opacity-35"
            >
              <span className="inline-flex items-center gap-1.5"><Save size={14} />{busy === 'subject' ? 'Saving…' : 'Save subject'}</span>
            </button>
          </div>
          <p className="mt-1.5 text-[10px] text-black/40">Use an HTTPS site URL or a mailto: address identifying the push sender.</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          onClick={generateKeys}
          disabled={busy === 'generate'}
          className="h-11 rounded-full bg-[#0A13E6] px-5 text-[11px] font-bold text-white disabled:opacity-50"
        >
          <span className="inline-flex items-center gap-1.5"><KeyRound size={14} />{busy === 'generate' ? 'Generating…' : config?.configured ? 'Replace VAPID keys' : 'Generate VAPID keys'}</span>
        </button>
        {privateKeyOnce && (
          <button type="button" onClick={() => setPrivateKeyOnce('')} className="h-11 rounded-full border-[1.5px] border-black bg-white px-4 text-[11px] font-bold">
            Hide private key
          </button>
        )}
      </div>

      <div className="rounded-[14px] border border-black/10 bg-[#F7F3EB] p-3 text-[10.5px] leading-relaxed text-black/50">
        The private key is encrypted at rest using the server's existing secret. Normal Admin Dashboard loads never return it.
        Replacing the VAPID key pair can invalidate existing browser subscriptions, so rotate it only when necessary.
      </div>
    </div>
  )
}

function OverviewPanel({ dashboard, setTab }) {
  const metrics = dashboard?.metrics || {}
  const statusCounts = dashboard?.statusCounts || {}
  const audits = dashboard?.lists?.auditLogs || []
  const work = statusCounts.work || []
  const awaitingCompletion = work.find((row) => row.status === 'awaiting_completion')?.count || 0
  const awaitingStart = work.find((row) => row.status === 'awaiting_start')?.count || 0
  const unfunded = (statusCounts.escrows || []).find((row) => row.status === 'not_funded')?.count || 0

  return (
    <>
      <section className="grid grid-cols-2 xl:grid-cols-3 gap-3">
        <Metric icon={Users} label="Users" value={metrics.users} sub={`${metrics.talent_users || 0} talent-capable · ${metrics.client_users || 0} client-capable`} />
        <Metric icon={Handshake} label="Active Deals" value={metrics.active_deals} sub={fmtMoney(metrics.active_deal_value)} />
        <Metric icon={BadgeCheck} label="Completed Deals" value={metrics.completed_deals} sub={`${fmtMoney(metrics.completed_deal_value)} settled`} />
        <Metric icon={Wallet} label="Escrow Liability" value={fmtMoney(metrics.escrow_liability)} sub="Outstanding secured customer funds, not profit" />
        <Metric icon={Wallet} label="Wallet Liability" value={fmtMoney(metrics.wallet_liability)} sub="Subscriber balances, not company income" />
        <Metric icon={Activity} label="Pending Withdrawals" value={metrics.pending_withdrawals} sub={fmtMoney(metrics.pending_withdrawal_value)} />
        <Metric icon={Gavel} label="Open Disputes" value={metrics.open_disputes} sub={`${metrics.active_hats || 0} active hats`} />
      </section>

      <section className="grid grid-cols-1 xl:grid-cols-5 gap-3">
        <div className="xl:col-span-3 bg-white rounded-[20px] border-[1.5px] border-black p-4">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <p className="text-[10px] font-bold tracking-widest uppercase text-black/35">Settlement pipeline</p>
              <h2 className="text-[16px] font-bold tracking-tight mt-0.5">Deal lifecycle</h2>
            </div>
            <button type="button" onClick={() => setTab('deals')} className="text-[11px] font-bold text-[#0A13E6]">
              View deals
            </button>
          </div>
          {work.length ? (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {work.map((row) => (
                <div key={row.status} className="rounded-[14px] bg-[#F7F3EB] p-3 min-w-0">
                  <StatusPill status={row.status} />
                  <p className="text-[21px] font-bold mt-2">{row.count}</p>
                  <p className="text-[10px] font-semibold text-black/40 truncate">{fmtMoney(row.amount)}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-black/40 font-medium">No deal lifecycle data yet.</p>
          )}
        </div>

        <div className="xl:col-span-2 bg-white rounded-[20px] border-[1.5px] border-black p-4">
          <p className="text-[10px] font-bold tracking-widest uppercase text-black/35">Needs attention</p>
          <h2 className="text-[16px] font-bold tracking-tight mt-0.5 mb-3">Operations queue</h2>
          <div className="space-y-2">
            <QueueItem label="Open disputes" value={metrics.open_disputes || 0} tone="danger" onClick={() => setTab('disputes')} />
            <QueueItem label="Pending Live reports & appeals" value={Number(metrics.pending_live_reports || 0) + Number(metrics.pending_live_appeals || 0)} tone="warning" onClick={() => setTab('live-moderation')} />
            <QueueItem label="Pending withdrawals" value={metrics.pending_withdrawals || 0} tone="warning" onClick={() => setTab('finance')} />
            <QueueItem label="Awaiting completion QR" value={awaitingCompletion} onClick={() => setTab('deals')} />
            <QueueItem label="Awaiting start QR" value={awaitingStart} onClick={() => setTab('deals')} />
            <QueueItem label="Unfunded deals" value={unfunded} onClick={() => setTab('deals')} />
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 xl:grid-cols-3 gap-3">
        <StatusSummary title="Escrow Status" rows={statusCounts.escrows || []} money />
        <WalletSummary rows={statusCounts.wallet || []} />
        <div className="bg-white rounded-[16px] border-[1.5px] border-black p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[13px] font-bold tracking-tight">Recent Admin Activity</h2>
            <button type="button" onClick={() => setTab('audit')} className="text-[10px] font-bold text-[#0A13E6]">Full log</button>
          </div>
          {!audits.length ? (
            <p className="text-[12px] text-black/40 font-medium">No admin actions recorded yet.</p>
          ) : (
            <div className="space-y-2.5">
              {audits.slice(0, 5).map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-3 text-[11px]">
                  <div className="min-w-0">
                    <p className="font-bold truncate">{cleanLabel(item.action)}</p>
                    <p className="text-black/40 truncate">@{item.admin_username || 'unknown'} · {cleanLabel(item.target_type)}</p>
                  </div>
                  <span className="text-black/35 whitespace-nowrap">{new Date(item.created_at).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="bg-white rounded-[20px] border-[1.5px] border-black p-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 mb-4">
          <div>
            <p className="text-[10px] font-bold tracking-widest uppercase text-black/35">Infrastructure</p>
            <h2 className="text-[16px] font-bold tracking-tight mt-0.5">Service readiness</h2>
          </div>
          <p className="text-[11px] text-black/40 font-medium">Configuration status only. Secrets are never exposed here.</p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
          <ServiceState label="Database" ready={dashboard?.services?.database} />
          <ServiceState label="Paystack" ready={dashboard?.services?.paystack} />
          <ServiceState label="Cloudinary" ready={dashboard?.services?.cloudinary} />
          <ServiceState label="Live media" ready={dashboard?.services?.live_media} fallback />
          <ServiceState label={dashboard?.services?.live_realtime?'Live updates':'Live updates (polling)'} ready={dashboard?.services?.live_media} />
          <ServiceState label="Push" ready={dashboard?.services?.push} />
        </div>
      </section>
    </>
  )
}

function ServiceState({ label, ready, fallback }) {
  return (
    <div className="rounded-[14px] border border-black/10 p-3">
      <div className="flex items-center gap-2">
        <span className={`w-2.5 h-2.5 rounded-full ${ready ? 'bg-green-500' : fallback ? 'bg-amber-400' : 'bg-red-400'}`} />
        <span className="text-[11px] font-bold">{label}</span>
      </div>
      <p className="text-[10px] text-black/45 font-medium mt-2">
        {ready ? 'Configured' : fallback ? 'Fallback mode' : 'Not configured'}
      </p>
    </div>
  )
}

function QueueItem({ label, value, tone, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full rounded-[13px] border border-black/10 px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:border-black/30 transition"
    >
      <span className="text-[12px] font-semibold text-black/65">{label}</span>
      <span className={`min-w-7 h-7 rounded-full px-2 grid place-items-center text-[11px] font-bold ${
        tone === 'danger'
          ? 'bg-red-50 text-red-700'
          : tone === 'warning'
            ? 'bg-amber-50 text-amber-700'
            : 'bg-[#F7F3EB] text-black'
      }`}>
        {value}
      </span>
    </button>
  )
}

function Metric({ icon: Icon, label, value, sub }) {
  return (
    <div className="bg-white rounded-[16px] border-[1.5px] border-black p-4 min-h-[112px]">
      <div className="flex items-center gap-2 text-black/45">
        <Icon size={14} />
        <span className="text-[10px] font-bold tracking-widest uppercase">{label}</span>
      </div>
      <p className="text-[24px] font-bold tracking-tight mt-3">{value ?? 0}</p>
      {sub && <p className="text-[11px] text-black/40 font-medium mt-1">{sub}</p>}
    </div>
  )
}

function StatusSummary({ title, rows, money }) {
  return (
    <div className="bg-white rounded-[16px] border-[1.5px] border-black p-4">
      <h2 className="text-[13px] font-bold tracking-tight mb-3">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-[12px] text-black/40 font-medium">No records yet.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.status} className="flex items-center justify-between gap-3 text-[12px]">
              <StatusPill status={row.status} />
              <span className="font-bold">{money ? fmtMoney(row.amount) : row.count}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function WalletSummary({ rows }) {
  return (
    <div className="bg-white rounded-[16px] border-[1.5px] border-black p-4">
      <h2 className="text-[13px] font-bold tracking-tight mb-3">Wallet Flow</h2>
      {rows.length === 0 ? (
        <p className="text-[12px] text-black/40 font-medium">No wallet activity yet.</p>
      ) : (
        <div className="space-y-2 max-h-[126px] overflow-y-auto pr-1">
          {rows.map((row) => {
            const credit = isWalletCredit(row.type)
            return (
              <div key={`${row.type}-${row.status}`} className="flex items-center justify-between gap-3 text-[12px]">
                <span className="font-semibold text-black/65">
                  {walletTypeLabel(row.type)} · {cleanLabel(row.status)}
                </span>
                <span className={`font-bold tabular-nums ${credit ? 'text-green-700' : 'text-black'}`}>
                  {walletSign(row.type)}{fmtMoney(row.amount)}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function UsersTable({ rows, adminId, onDeleted }) {
  const [selected,setSelected]=useState(null)
  const [search,setSearch]=useState('')
  const [results,setResults]=useState([])
  const [finding,setFinding]=useState(false)
  const [lookupError,setLookupError]=useState('')
  useEffect(()=>{
    if(search.trim().length<2){setResults([]);setLookupError('');setFinding(false);return undefined}
    let active=true
    setFinding(true)
    const timer=setTimeout(()=>{
      api.searchAdminUsers(search.trim()).then(data=>{
        if(active){setResults(data.users||[]);setLookupError('')}
      }).catch(err=>{
        if(active)setLookupError(err.message||'Could not search subscribers.')
      }).finally(()=>{if(active)setFinding(false)})
    },300)
    return ()=>{active=false;clearTimeout(timer)}
  },[search])
  const visible=search.trim().length>=2?results:rows
  return (
    <>
    <div className="mb-4 rounded-xl border border-black/10 bg-white p-4">
      <label htmlFor="admin-user-search" className="block text-[12px] font-bold">Find any subscriber</label>
      <p className="mb-2 text-[11px] text-black/50">Search the full database by username, name or email. The dashboard below otherwise shows recent accounts.</p>
      <input id="admin-user-search" type="search" value={search}
        onChange={event=>setSearch(event.target.value)} placeholder="Username, name or email…"
        className="h-11 w-full rounded-xl border border-black/15 px-3 text-[13px] outline-none focus:ring-2 focus:ring-[#0A13E6]"/>
      {finding&&<p role="status" className="mt-2 text-[11px] text-black/50">Searching subscriber records…</p>}
      {lookupError&&<p role="alert" className="mt-2 text-[11px] text-red-700">{lookupError}</p>}
      {search.trim().length>=2&&!finding&&!lookupError&&<p className="mt-2 text-[11px] text-black/50">{visible.length} matching subscriber(s) displayed</p>}
    </div>
    <Table empty="No users found." rowCount={visible.length}>
      <thead>
        <tr>
          <Th>User</Th>
          <Th>Role</Th>
          <Th>Hats</Th>
          <Th>Wallet</Th>
          <Th>Admin</Th>
          <Th>Joined</Th>
          <Th>Actions</Th>
        </tr>
      </thead>
      <tbody>
        {visible.map((u) => (
          <tr key={u.id} className="border-t border-black/10">
            <Td>
              <p className="font-bold"><UserIdentity user={u} layout="inline" showAvatar={false} nameClassName="font-bold" usernameClassName="font-semibold text-black/50" /></p>
              <p className="text-black/40">{u.email}</p>
              <p className="text-black/35">{[u.lga, u.country].filter(Boolean).join(', ') || '—'}</p>
            </Td>
            <Td>
              <StatusPill status={u.role} />
            </Td>
            <Td>{u.hats_count}</Td>
            <Td>{fmtMoney(u.wallet_balance)}</Td>
            <Td>{u.is_admin ? <BadgeCheck size={16} className="text-[#0A13E6]" /> : '—'}</Td>
            <Td>{fmtDate(u.created_at)}</Td>
            <Td>
              {u.id === adminId || u.is_admin
                ? <span className="text-[11px] text-black/35">Protected</span>
                : <button type="button" onClick={() => setSelected(u)}
                    aria-label={`Delete subscriber @${u.username} and related data`}
                    className="inline-flex min-h-10 items-center gap-2 rounded-full border border-red-200 px-4 text-[11px] font-bold text-red-700 hover:bg-red-50">
                    Delete user
                  </button>}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
    {selected && <AdminUserErasure user={selected} onClose={()=>setSelected(null)} onDeleted={onDeleted}/>}
    </>
  )
}

function HatsTable({ rows, busy, runAction }) {
  return (
    <Table empty="No hats found." rowCount={rows.length}>
      <thead>
        <tr>
          <Th>Hat</Th>
          <Th>Role</Th>
          <Th>Score</Th>
          <Th>Activity</Th>
          <Th>Status</Th>
          <Th>Created</Th>
          <Th>Action</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((h) => (
          <tr key={h.id} className="border-t border-black/10">
            <Td>
              <p className="font-bold">{h.hat_title}</p>
              <p className="text-black/40"><UserIdentity user={identityFromHat(h)} layout="inline" showAvatar={false} nameClassName="font-semibold text-black/60" usernameClassName="font-semibold text-black/40" /> · {h.category}</p>
              <p className="text-black/35">{h.media_count} media</p>
            </Td>
            <Td>
              <StatusPill status={h.role} />
            </Td>
            <Td>{h.orbit_score || 0}</Td>
            <Td>
              <p>{h.views || 0} views</p>
              <p className="text-black/40">{h.likes || 0} likes · {h.bookings || 0} bookings</p>
            </Td>
            <Td>
              <StatusPill status={h.active ? 'active' : 'inactive'} />
            </Td>
            <Td>{fmtDate(h.created_at)}</Td>
            <Td>
              <ActionButton
                disabled={busy === `hat-${h.id}`}
                danger={h.active}
                onClick={() =>
                  runAction(
                    `hat-${h.id}`,
                    { action: 'set_hat_active', hatId: h.id, active: !h.active },
                    `${h.active ? 'Deactivate' : 'Reactivate'} "${h.hat_title}"?`,
                  )
                }
              >
                {h.active ? 'Deactivate' : 'Reactivate'}
              </ActionButton>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function ApplicationsTable({ rows, busy, runAction }) {
  return (
    <Table empty="No applications found." rowCount={rows.length}>
      <thead>
        <tr>
          <Th>Application</Th>
          <Th>Status</Th>
          <Th>Message</Th>
          <Th>Updated</Th>
          <Th>Actions</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id} className="border-t border-black/10">
            <Td>
              <p className="font-bold"><UserIdentity user={identityFromRow(a, 'applicant')} layout="inline" showAvatar={false} nameClassName="font-bold" usernameClassName="font-semibold text-black/50" /></p>
              <p className="text-black/40">{a.hat_title}</p>
              <p className="text-black/35">Owner <UserIdentity user={identityFromRow(a, 'hat_owner')} layout="inline" showAvatar={false} nameClassName="font-semibold text-black/50" usernameClassName="font-semibold text-black/35" /></p>
            </Td>
            <Td>
              <StatusPill status={a.status} />
            </Td>
            <Td className="max-w-[280px]">
              <p className="line-clamp-2">{a.message || '—'}</p>
            </Td>
            <Td>{fmtDate(a.updated_at || a.created_at)}</Td>
            <Td>
              <div className="flex flex-wrap gap-2">
                {['accepted', 'rejected', 'withdrawn', 'pending'].map((status) => (
                  <ActionButton
                    key={status}
                    disabled={busy === `application-${a.id}` || a.status === status}
                    danger={status === 'rejected' || status === 'withdrawn'}
                    onClick={() =>
                      runAction(
                        `application-${a.id}`,
                        { action: 'set_application_status', applicationId: a.id, status },
                        `Set this application to ${status}?`,
                      )
                    }
                  >
                    {cleanLabel(status)}
                  </ActionButton>
                ))}
              </div>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function EscrowsTable({ rows, busy, runAction }) {
  return (
    <Table empty="No escrows found." rowCount={rows.length}>
      <thead>
        <tr>
          <Th>Booking</Th>
          <Th>Parties</Th>
          <Th>Amount</Th>
          <Th>Escrow</Th>
          <Th>Work</Th>
          <Th>Reference</Th>
          <Th>Created</Th>
          <Th>Action</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((e) => (
          <tr key={e.id} className="border-t border-black/10">
            <Td>
              <p className="font-bold">{e.hat_title || 'Deleted hat'}</p>
              <p className="text-black/35">#{shortId(e.id)}</p>
            </Td>
            <Td>
              <p>Client {e.client_username ? <UserIdentity user={identityFromRow(e, 'client')} layout="inline" showAvatar={false} nameClassName="font-semibold" usernameClassName="font-semibold text-black/50" /> : '—'}</p>
              <p className="text-black/40">Talent {e.talent_username ? <UserIdentity user={identityFromRow(e, 'talent')} layout="inline" showAvatar={false} nameClassName="font-semibold text-black/60" usernameClassName="font-semibold text-black/40" /> : '—'}</p>
            </Td>
            <Td>{fmtMoney(e.amount)}</Td>
            <Td>
              {(() => {
                const commercial = commercialStatusForDeal(e)
                const payment = paymentStatusForDeal(e)
                return (
                  <>
                    <StatusPill status={e.status === 'not_funded' ? commercial : e.status} />
                    {e.status === 'not_funded' && (
                      <p className="text-[10px] text-black/50 mt-1">
                        {payment === 'checkout_pending'
                          ? 'Checkout in progress'
                          : commercial === 'negotiating'
                            ? `${Number(e.pending_offers_count || 0) > 0 ? `${e.pending_offers_count} pending offer · ` : ''}Not funded`
                            : commercial === 'pending_acceptance'
                              ? 'Pending acceptance · Not funded'
                              : 'Sealed · Awaiting funding'}
                      </p>
                    )}
                    {Number(e.start_released_amount || 0) > 0 && (
                      <p className="text-[10px] text-black/40 mt-1">{fmtMoney(e.start_released_amount)} start release</p>
                    )}
                  </>
                )
              })()}
            </Td>
            <Td>
              <StatusPill status={workStatusForDeal(e)} />
              {e.work_started_at && <p className="text-[10px] text-black/35 mt-1">Started {fmtDate(e.work_started_at)}</p>}
            </Td>
            <Td className="max-w-[220px]">
              <p className="truncate">{e.payment_reference || '—'}</p>
            </Td>
            <Td>{fmtDate(e.created_at)}</Td>
            <Td>
              {e.status === 'not_funded' && !e.checkout_locked_at ? (
                <ActionButton
                  disabled={busy === `escrow-${e.id}`}
                  danger
                  onClick={() =>
                    runAction(
                      `escrow-${e.id}`,
                      { action: 'cancel_unfunded_escrow', escrowId: e.id },
                      'Cancel this unfunded escrow?',
                    )
                  }
                >
                  Cancel
                </ActionButton>
              ) : (
                <span className="text-black/35">—</span>
              )}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function WalletTable({ rows, busy, runAction }) {
  return (
    <Table empty="No wallet transactions found." rowCount={rows.length}>
      <thead>
        <tr>
          <Th>User</Th>
          <Th>Type</Th>
          <Th>Amount</Th>
          <Th>Balance After</Th>
          <Th>Status</Th>
          <Th>Reference</Th>
          <Th>Date</Th>
          <Th>Action</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => {
          const credit = isWalletCredit(t.type)
          return (
            <tr key={t.id} className="border-t border-black/10">
              <Td>{t.username ? <UserIdentity user={resolveIdentity({ username: t.username, fullName: t.user_full_name, role: t.user_role, companySuffix: t.user_company_suffix })} layout="inline" showAvatar={false} nameClassName="font-semibold" usernameClassName="font-semibold text-black/50" /> : '—'}</Td>
              <Td>{walletTypeLabel(t.type, { escrowId: t.escrow_id })}</Td>
              <Td className={credit ? 'text-green-700 font-bold tabular-nums' : 'font-bold tabular-nums'}>
                {walletSign(t.type)}
                {fmtMoney(t.amount)}
              </Td>
              <Td>{fmtMoney(t.balance_after)}</Td>
              <Td>
                <StatusPill status={t.status} />
              </Td>
              <Td className="max-w-[240px]">
                <p className="truncate">{t.reference || '—'}</p>
              </Td>
              <Td>{fmtDate(t.created_at)}</Td>
              <Td>
                {t.type === 'withdrawal' ? (
                  <div className="flex flex-wrap gap-2">
                    {['pending', 'success', 'failed'].map((status) => (
                      <ActionButton
                        key={status}
                        disabled={busy === `withdrawal-${t.id}` || t.status === status}
                        danger={status === 'failed'}
                        onClick={() =>
                          runAction(
                            `withdrawal-${t.id}`,
                            { action: 'set_withdrawal_status', transactionId: t.id, status },
                            `Mark this withdrawal as ${status}? This updates status only.`,
                          )
                        }
                      >
                        {status}
                      </ActionButton>
                    ))}
                  </div>
                ) : (
                  <span className="text-black/35">—</span>
                )}
              </Td>
            </tr>
          )
        })}
      </tbody>
    </Table>
  )
}

function AuditTable({ rows }) {
  return (
    <Table empty="No audit logs yet." rowCount={rows.length}>
      <thead>
        <tr>
          <Th>Admin</Th>
          <Th>Action</Th>
          <Th>Target</Th>
          <Th>Metadata</Th>
          <Th>Date</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((log) => (
          <tr key={log.id} className="border-t border-black/10">
            <Td>{log.admin_username ? <UserIdentity user={identityFromRow(log, 'admin')} layout="inline" showAvatar={false} nameClassName="font-semibold" usernameClassName="font-semibold text-black/50" /> : 'unknown'}</Td>
            <Td>{cleanLabel(log.action)}</Td>
            <Td>
              <p>{cleanLabel(log.target_type)}</p>
              <p className="text-black/35">#{shortId(log.target_id)}</p>
            </Td>
            <Td className="max-w-[320px]">
              <p className="truncate">{JSON.stringify(log.metadata || {})}</p>
            </Td>
            <Td>{fmtDate(log.created_at)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function Table({ children, empty, rowCount }) {
  if (!rowCount) {
    return (
      <div className="p-8 text-center">
        <p className="text-[13px] text-black/45 font-medium">{empty}</p>
      </div>
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-[920px] w-full text-left text-[12px]">
        {children}
      </table>
    </div>
  )
}

function Th({ children }) {
  return (
    <th className="px-4 py-3 bg-[#F7F3EB] text-[10px] font-bold tracking-widest uppercase text-black/50">
      {children}
    </th>
  )
}

function Td({ children, className = '' }) {
  return <td className={`px-4 py-3 align-top font-medium text-black/70 ${className}`}>{children}</td>
}

function StatusPill({ status }) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${
        STATUS_STYLE[status] || 'bg-[#F5F3EF] text-black/55'
      }`}
    >
      {cleanLabel(status)}
    </span>
  )
}

function ActionButton({ children, disabled, danger, onClick }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`h-8 px-3 rounded-full border-[1.5px] text-[11px] font-semibold capitalize transition disabled:opacity-40 ${
        danger
          ? 'border-red-200 bg-red-50 text-red-600 hover:border-red-400'
          : 'border-black/10 bg-white text-black/60 hover:border-black hover:text-black'
      }`}
    >
      {children}
    </button>
  )
}
