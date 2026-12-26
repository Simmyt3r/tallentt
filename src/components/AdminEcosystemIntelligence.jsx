// Path: src/components/AdminEcosystemIntelligence.jsx
// Admin consolidated view for:
//  - Part VII §27: The 3 Data Intelligence Dashboards + 9-Stage ODMS Funnel + Cost Monitoring
//  - Part I §5: ODP Initiatives & Paid Matching Requests
//  - Part VI §18: External Organiser Oversight & Scoped Permissions
//  - Part IX §34–35: 6-Category Hall of Fame Awards & Independent Appeals Review Unit
//  - Part XII §43: Version-Controlled Configurable Rules
import { useCallback, useEffect, useState } from 'react'
import { BarChart3, Building2, Crown, Scale, ShieldCheck, Sliders } from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import {
  APPEAL_DECISIONS,
  HALL_OF_FAME_CATEGORIES,
  PERMISSION_DOMAINS,
  RECOGNITION_DISTINCTIONS,
} from '../../shared/ecosystem.js'

export default function AdminEcosystemIntelligence() {
  const [section, setSection] = useState('dashboards')
  const [intel, setIntel] = useState(null)
  const [gov, setGov] = useState(null)
  const [organisers, setOrganisers] = useState([])
  const [odpList, setOdpList] = useState([])
  const [configs, setConfigs] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [awardForm, setAwardForm] = useState({
    user_id: '', category: 'overall_top_talents', title: '', period_label: '2026', recognition_kind: 'achievement', niche_label: '',
  })
  const [odpForm, setOdpForm] = useState({ title: '', partner_organisation: '', initiative_type: 'corporate_sourcing', scope_summary: '' })
  const [cfgForm, setCfgForm] = useState({ config_domain: 'match_thresholds', config_json: '{"excellentMin":80,"strongMin":60,"relevantMin":40}', notes: '' })

  const load = useCallback(async () => {
    setError('')
    try {
      const [iRes, gRes, oRes, odpRes, cRes] = await Promise.all([
        ecosystemApi.getIntelligence('platform'),
        ecosystemApi.getGovernanceOverview(),
        ecosystemApi.adminListOrganisers(),
        ecosystemApi.listOdp(),
        ecosystemApi.getConfigVersions(),
      ])
      setIntel(iRes.dashboards)
      setGov(gRes)
      setOrganisers(oRes.organisers || [])
      setOdpList(odpRes.initiatives || [])
      setConfigs(cRes.versions || [])
    } catch (err) {
      setError(err.message || 'Apply the Consolidated Ecosystem migration first.')
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function issueAward(e) {
    e.preventDefault()
    setNotice('')
    setError('')
    try {
      await ecosystemApi.adminIssueHofAward(awardForm)
      setNotice('Hall of Fame award issued and audited.')
      setAwardForm({ ...awardForm, title: '', user_id: '' })
      await load()
    } catch (err) { setError(err.message) }
  }

  async function createOdp(e) {
    e.preventDefault()
    setNotice('')
    setError('')
    try {
      await ecosystemApi.createOdp(odpForm)
      setNotice('ODP initiative recorded.')
      setOdpForm({ title: '', partner_organisation: '', initiative_type: 'corporate_sourcing', scope_summary: '' })
      await load()
    } catch (err) { setError(err.message) }
  }

  async function saveConfig(e) {
    e.preventDefault()
    setNotice('')
    setError('')
    try {
      const parsed = JSON.parse(cfgForm.config_json)
      await ecosystemApi.saveConfigVersion({ config_domain: cfgForm.config_domain, config_json: parsed, notes: cfgForm.notes, activate: true })
      setNotice('New configuration version activated.')
      await load()
    } catch (err) { setError(err.message || 'Invalid JSON configuration.') }
  }

  return (
    <div className="space-y-5 p-4">
      <div className="flex flex-wrap gap-2">
        {[
          ['dashboards', '3 Intelligence Dashboards', BarChart3],
          ['organisers', 'Organiser Oversight', Building2],
          ['odp', 'ODP & Paid Matching', ShieldCheck],
          ['governance', 'Hall of Fame & Appeals', Crown],
          ['config', 'Configurable Rules', Sliders],
        ].map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSection(id)}
            aria-pressed={section === id}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-[11.5px] font-bold ${
              section === id ? 'border-[#0A13E6] bg-[#0A13E6] text-white' : 'border-black/15 bg-white hover:border-[#0A13E6]'
            }`}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-[12px] text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3 text-[12px] font-bold text-[#0A13E6]">{notice}</p>}

      {section === 'dashboards' && intel && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-black/10 p-4">
            <h3 className="text-[14px] font-black">1. Platform Management Dashboard — 9-Stage ODMS Funnel</h3>
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
              {(intel.platform_management?.funnel_9_stage || []).map((step) => (
                <div key={step.stage} className="rounded-xl bg-[#F8F9FC] p-2.5 text-center">
                  <p className="text-[18px] font-black tabular-nums text-[#0A13E6]">{step.count}</p>
                  <p className="text-[10px] font-semibold leading-tight text-black/60">{step.stage}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-black/60">
              Open governance cases: <strong>{intel.platform_management?.open_governance_cases || 0}</strong> ·
              Total EOMS opportunities: <strong>{intel.platform_management?.opportunities_health?.total || 0}</strong> ·
              Sponsored: <strong>{intel.platform_management?.opportunities_health?.sponsored || 0}</strong>
            </p>
          </section>

          <section className="rounded-2xl border border-black/10 p-4">
            <h3 className="text-[14px] font-black">2. Subscriber / Client Intelligence (Personal View)</h3>
            <div className="mt-2 grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-5">
              {Object.entries(intel.subscriber_client || {}).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-black/10 p-2.5">
                  <p className="text-[16px] font-black tabular-nums">{v}</p>
                  <p className="text-[10px] text-black/55">{k.replace(/_/g, ' ')}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-black/10 p-4">
            <h3 className="text-[14px] font-black">3. Niche &amp; Market Intelligence (Aggregated)</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <p className="text-[11px] font-bold text-black/60">Demand by engagement type</p>
                {(intel.niche_market?.demand_by_engagement_type || []).map((row) => (
                  <div key={row.engagement_type} className="flex justify-between border-b border-black/5 py-1 text-[11.5px]">
                    <span>{row.engagement_type.replace(/_/g, ' ')}</span>
                    <span className="font-bold">{row.open_count} open / {row.opportunity_count} total</span>
                  </div>
                ))}
              </div>
              <div>
                <p className="text-[11px] font-bold text-black/60">Cost monitoring</p>
                {(intel.platform_management?.costs || []).length === 0 ? (
                  <p className="py-1 text-[11px] text-black/50">No matching cost events logged yet.</p>
                ) : intel.platform_management.costs.map((c) => (
                  <div key={c.category} className="flex justify-between border-b border-black/5 py-1 text-[11.5px]">
                    <span>{c.category}</span>
                    <span className="font-bold">{Math.round(c.total_units)} units</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {section === 'organisers' && (
        <div className="space-y-3">
          {organisers.length === 0 ? (
            <p className="text-[12px] text-black/55">No External Organiser accounts submitted yet.</p>
          ) : organisers.map((org) => (
            <div key={org.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 p-3 text-[12px]">
              <div>
                <p className="font-black">{org.organisation_name} <span className="font-normal text-black/55">(@{org.owner_username})</span></p>
                <p className="text-[11px] text-black/60">Status: {org.status} · Recognition issuance: {org.can_issue_chombutar_recognition ? 'Yes' : 'No'} · {PERMISSION_DOMAINS.length} separate domains available</p>
              </div>
              <div className="flex gap-1.5">
                {['active', 'restricted', 'suspended'].map((st) => (
                  <button key={st} type="button" onClick={async () => { await ecosystemApi.adminUpdateOrganiser({ organiser_account_id: org.id, status: st }); load() }} className="rounded-full border border-black/15 px-2.5 py-1 text-[10.5px] font-bold">
                    {st}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {section === 'odp' && (
        <div className="space-y-4">
          <form onSubmit={createOdp} className="grid gap-2 rounded-xl border border-black/10 p-4 sm:grid-cols-2">
            <input required placeholder="ODP initiative title" value={odpForm.title} onChange={(e) => setOdpForm((f) => ({ ...f, title: e.target.value }))} className="min-h-9 rounded-lg border border-black/15 px-3 text-[12px]" />
            <input required placeholder="Partner / Sponsor organisation" value={odpForm.partner_organisation} onChange={(e) => setOdpForm((f) => ({ ...f, partner_organisation: e.target.value }))} className="min-h-9 rounded-lg border border-black/15 px-3 text-[12px]" />
            <textarea rows={2} placeholder="Scope & disclosed fee arrangement…" value={odpForm.scope_summary} onChange={(e) => setOdpForm((f) => ({ ...f, scope_summary: e.target.value }))} className="rounded-lg border border-black/15 p-2 text-[12px] sm:col-span-2" />
            <button type="submit" className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white sm:w-fit">Log ODP initiative</button>
          </form>
          {odpList.map((i) => (
            <div key={i.id} className="rounded-xl border border-black/10 p-3 text-[12px]">
              <p className="font-black">{i.title} — {i.partner_organisation}</p>
              <p className="text-[11px] text-black/60">{i.initiative_type} · {i.status} · Fee disclosed: {i.fee_disclosed ? 'Yes' : 'Pending'}</p>
            </div>
          ))}
        </div>
      )}

      {section === 'governance' && (
        <div className="space-y-4">
          <form onSubmit={issueAward} className="grid gap-2 rounded-xl border border-black/10 p-4 sm:grid-cols-2">
            <h3 className="text-[14px] font-black sm:col-span-2">Issue Hall of Fame Award (6 Approved Categories)</h3>
            <input required placeholder="Recipient User UUID" value={awardForm.user_id} onChange={(e) => setAwardForm((f) => ({ ...f, user_id: e.target.value }))} className="min-h-9 rounded-lg border border-black/15 px-3 text-[12px]" />
            <input required placeholder="Award title" value={awardForm.title} onChange={(e) => setAwardForm((f) => ({ ...f, title: e.target.value }))} className="min-h-9 rounded-lg border border-black/15 px-3 text-[12px]" />
            <select value={awardForm.category} onChange={(e) => setAwardForm((f) => ({ ...f, category: e.target.value }))} className="min-h-9 rounded-lg border border-black/15 bg-white px-3 text-[12px]">
              {HALL_OF_FAME_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
            <select value={awardForm.recognition_kind} onChange={(e) => setAwardForm((f) => ({ ...f, recognition_kind: e.target.value }))} className="min-h-9 rounded-lg border border-black/15 bg-white px-3 text-[12px]">
              {RECOGNITION_DISTINCTIONS.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
            </select>
            <button type="submit" className="min-h-9 rounded-full bg-[#7A5200] px-4 text-[12px] font-bold text-white sm:w-fit">Issue award</button>
          </form>

          <div className="space-y-2 rounded-xl border border-black/10 p-4">
            <h3 className="flex items-center gap-1.5 text-[14px] font-black"><Scale size={15} /> Independent Appeals &amp; Cases</h3>
            <p className="text-[11px] text-black/55">
              Appeals decisions support: {APPEAL_DECISIONS.map((d) => d.label).join(' · ')}. Second-officer review enforces segregation of duties.
            </p>
            {(gov?.appeals || []).length === 0 && (gov?.cases || []).length === 0 && (
              <p className="text-[12px] text-black/50">No open appeals or governance cases.</p>
            )}
          </div>
        </div>
      )}

      {section === 'config' && (
        <div className="space-y-4">
          <form onSubmit={saveConfig} className="space-y-2 rounded-xl border border-black/10 p-4">
            <h3 className="text-[14px] font-black">Version-Controlled Configurable Rules (Part XII §43)</h3>
            <select value={cfgForm.config_domain} onChange={(e) => setCfgForm((f) => ({ ...f, config_domain: e.target.value }))} className="min-h-9 w-full rounded-lg border border-black/15 bg-white px-3 text-[12px]">
              <option value="match_thresholds">match_thresholds</option>
              <option value="rating_thresholds">rating_thresholds</option>
              <option value="notification_defaults">notification_defaults</option>
              <option value="hof_award_rules">hof_award_rules</option>
              <option value="odp_pricing">odp_pricing</option>
              <option value="paid_matching_tiers">paid_matching_tiers</option>
              <option value="retention_policy">retention_policy</option>
            </select>
            <textarea rows={3} value={cfgForm.config_json} onChange={(e) => setCfgForm((f) => ({ ...f, config_json: e.target.value }))} className="w-full rounded-lg border border-black/15 p-2 font-mono text-[11px]" />
            <input placeholder="Change rationale…" value={cfgForm.notes} onChange={(e) => setCfgForm((f) => ({ ...f, notes: e.target.value }))} className="min-h-9 w-full rounded-lg border border-black/15 px-3 text-[12px]" />
            <button type="submit" className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white">Activate new config version</button>
          </form>
          {configs.map((v) => (
            <div key={v.id} className="rounded-lg border border-black/10 p-2.5 text-[11px]">
              <strong>{v.config_domain}</strong> v{v.version_number} ({v.status}) — {JSON.stringify(v.config_json)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
