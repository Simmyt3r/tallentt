import {useEffect,useState,useCallback} from 'react'
import {Link,useLocation} from 'react-router-dom'
import {CircleHelp} from 'lucide-react'
import {api} from '../lib/api.js'
import {useAuth} from '../context/AuthContext.jsx'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import {
  MILESTONE_ENGAGEMENT_OPTIONS,
  canonicalSealVerb,
  engagementFromVerbParam,
  sourceMatchesEngagement,
} from '../../shared/milestoneEngagements.js'
import {MILESTONE_EXPLANATORY_TOPICS} from '../data/helpTopics.js'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export default function MilestoneCenter(){
  const {user}=useAuth()
  const location=useLocation()
  const params=new URLSearchParams(location.search)
  const [engagement,setEngagement]=useState(()=>engagementFromVerbParam(params.get('verb')))
  const [source,setSource]=useState(params.get('source')||'')
  const [selectedSource,setSelectedSource]=useState('')
  const [eligibleSources,setEligibleSources]=useState([])
  const [allowance,setAllowance]=useState(null)
  const [orbit,setOrbit]=useState(null)
  const [seals,setSeals]=useState([])
  const [cases,setCases]=useState([])
  const [appealNotes,setAppealNotes]=useState({})
  const [busy,setBusy]=useState('')
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const refresh=useCallback(async()=>{
    const responses=await Promise.allSettled([
      api.getHatAllowance(),api.getMilestoneSeals(),api.getDiscoveryCases(),api.getMyOrbitScore(),
    ])
    setAllowance(responses[0].status==='fulfilled'?responses[0].value:null)
    setSeals(responses[1].status==='fulfilled'?responses[1].value.seals||[]:[])
    setEligibleSources(responses[1].status==='fulfilled'?responses[1].value.sources||[]:[])
    setCases(responses[2].status==='fulfilled'?responses[2].value.cases||[]:[])
    setOrbit(responses[3].status==='fulfilled'?responses[3].value:null)
    const failures=responses.filter(item=>item.status==='rejected')
    if(failures.length) setError(failures[0].reason?.message||'Milestones need a database upgrade.')
    else setError('')
    setLoading(false)
  },[])
  useEffect(()=>{void refresh()},[refresh])
  async function submit(action,payload){
    setBusy(action);setError('');setNotice('')
    try{
      const result=await api.milestoneSealAction({action,...payload})
      setNotice(result.status==='sealed'?'Both parties confirmed. Verified points were recorded once.':
        result.status==='pending'?'Seal created. The other participant must confirm.':'Pending Seal cancelled.')
      if(action==='seal_create'){setSelectedSource('');setSource('')}
      await refresh()
    }catch(e){setError(e.message||'Could not update this Seal.')}
    finally{setBusy('')}
  }
  async function appeal(item){
    setBusy('appeal:'+item.id);setError('');setNotice('')
    try{
      await api.discoveryAction('discovery_appeal',{session_id:item.id,explanation:appealNotes[item.id]||''})
      setNotice('Appeal sent to Admin for review.')
      await refresh()
    }catch(e){setError(e.message||'Could not submit appeal.')}
    finally{setBusy('')}
  }
  const byVerb=orbit?.milestones?.verified?.by_verb||[]
  const scored=verb=>byVerb.filter(item=>item.verb===verb).reduce((total,item)=>total+Number(item.points||0),0)
  const verifiedUnlocks=Object.entries(allowance?.credits||{})
    .filter(([verb])=>verb!=='Showcase')
    .reduce((sum,[,count])=>sum+Number(count||0),0)
  const showcaseMax=1+Math.floor(verifiedUnlocks/10)
  const visibleSources=eligibleSources.filter(item=>sourceMatchesEngagement(item,engagement))
  const selectedItem=visibleSources.find(item=>item.source_id===selectedSource)||null
  const sourceToSubmit=source.trim()||selectedSource
  const submitVerb=selectedItem?selectedItem.verb:(engagement==='Sponsorship'?'Sponsorship':canonicalSealVerb(engagement))
  const canSign=item=>item.status==='pending' &&
    ((item.client_id===user?.id&&!item.client_signed_at)||
     (item.talent_id===user?.id&&!item.talent_signed_at))
  const canCancel=item=>item.status==='pending'&&item.created_by===user?.id
  return <div className="mx-auto max-w-4xl space-y-6 pb-10">
    <CompactPageHeader title="Verified Milestones" showSearch={false}/>
    {loading&&<p className="text-[12px] text-black/50">Loading milestone evidence…</p>}
    {error&&<p className="rounded-xl bg-red-50 p-3 text-[12px] text-red-700" role="alert">{error}</p>}
    {notice&&<p className="rounded-xl bg-blue-50 p-3 text-[12px] text-blue-800" role="status">{notice}</p>}

    {allowance&&<section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-bold">My Hat allowance</h2>
        <Link to="/my-hats" className="text-[12px] font-semibold text-[#0A13E6] hover:underline">Manage my Hats</Link>
      </div>
      <p className="text-[14px] font-semibold tabular-nums">
        {allowance.used} used / {allowance.total} available · {allowance.remaining} remaining
      </p>
      <div className="flex flex-wrap gap-2 text-[11px] text-black/70">
        {Object.entries(allowance.credits||{}).filter(([,value])=>value>0).map(([key,value])=>
          <span className="rounded-full bg-black/5 px-3 py-1.5" key={key}>{key}: +{value} slots</span>)}
      </div>
    </section>}

    {orbit&&<section className="space-y-3" aria-label="Seven Verbs Orbit evidence">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-bold">My verified Orbit milestones</h2>
        <span className="text-[12px] font-semibold tabular-nums text-black/60">
          Showcase: {scored('Showcase').toFixed(1)} / {showcaseMax.toFixed(1)} pts ({showcaseMax===1?'10-Hat cycle':`${showcaseMax} cycles`})
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          {name:'Book',points:scored('Book'),note:'Completed paid bookings (+5.0 weight, +10 slots)'},
          {name:'Collab',points:scored('Collab'),note:'Two-party Collab Seals (+3.0 weight, +6 slots)'},
          {name:'Hire',points:scored('Hire'),note:'Confirmed employment Seals (+10.0 weight, +10 slots)'},
          {name:'Sponsor',points:scored('Sponsor'),note:'Settled sponsor Seals (+5.0 weight, +10 slots)'},
          {name:'Discover',points:scored('Discover'),note:'Qualified first-time discovery (+1.0 weight, +2 slots)'},
          {name:'Explorer',points:scored('Explorer'),note:'You discovered verified Talent (+1.0 weight)'},
          {name:'Showcase',points:scored('Showcase'),note:'Published approved Hats (+0.1 weight)'},
          {name:'KeepUp',points:Number(orbit.milestones?.keep_up?.points||0),note:'Active first-time followers (+1.0 weight, +3 slots)'},
        ].map(item=><div key={item.name} className="rounded-xl border border-black/10 bg-white p-3">
          <p className="text-[11px] font-bold text-black/60">{item.name}</p>
          <p className="mt-1 text-[22px] font-black tabular-nums">+{item.points.toFixed(1)}</p>
          <p className="mt-1 text-[11px] text-black/45">{item.note}</p>
        </div>)}
      </div>
    </section>}

    <section className="space-y-3">
      <h2 className="text-[16px] font-bold">Request a verified Seal</h2>
      <form onSubmit={e=>{e.preventDefault();if(UUID.test(sourceToSubmit))void submit('seal_create',{verb:submitVerb,source_id:sourceToSubmit});else setError('Choose a verified record or enter its source ID.')}}
        className="grid gap-3 sm:grid-cols-[1fr_1.8fr_auto] sm:items-end">
        <label className="space-y-1 text-[12px] font-semibold">
          <span>Milestone</span>
          <select value={engagement} onChange={e=>{setEngagement(e.target.value);setSelectedSource('');setSource('')}} className="h-11 w-full rounded-xl border border-black/15 bg-white px-3">
            {MILESTONE_ENGAGEMENT_OPTIONS.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-[12px] font-semibold">
          <span>Eligible verified transaction</span>
          <select value={selectedSource} onChange={e=>{setSelectedSource(e.target.value);setSource('')}}
            aria-label="Eligible verified transaction" className="h-11 w-full rounded-xl border border-black/15 bg-white px-3">
            <option value="">{visibleSources.length?'Choose a completed transaction…':'No eligible records yet'}</option>
            {visibleSources.map(item=><option key={item.source_id} value={item.source_id}>
              {item.title||item.engagement_type||item.verb} · @{item.counterparty}
              {item.occurred_at?' · '+new Date(item.occurred_at).toLocaleDateString('en-NG'):''}
            </option>)}
          </select>
        </label>
        <button type="submit" disabled={!!busy||!sourceToSubmit} className="h-11 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-50">Request Seal</button>
      </form>
      <details className="text-[12px] text-black/60" open={undefined}>
        <summary className="cursor-pointer font-semibold">Have a source ID instead?</summary>
        <label className="mt-2 block max-w-md space-y-1">
          <span className="block">Recorded transaction or agreement UUID</span>
          <input value={source} onChange={e=>{setSource(e.target.value);setSelectedSource('')}}
            maxLength={36} placeholder="Paste a source UUID"
            aria-label="Manual verified source ID"
            className="h-11 w-full rounded-xl border border-black/15 px-3"/>
        </label>
      </details>
      {!seals.length?<p className="py-3 text-[12px] text-black/50">No Seal requests recorded yet.</p>:
        <div className="divide-y divide-black/10">
          {seals.map(item=><article key={item.id} className="py-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-[13px]">{item.verb} Seal</strong>
              <span className="text-[11px] font-semibold capitalize">{item.status}</span>
            </div>
            <p className="break-all text-[11px] text-black/55">Source: {item.source_id}</p>
            <p className="text-[12px] text-black/60">
              Client: {item.client_signed_at?'Confirmed':'Awaiting confirmation'} ·
              Talent: {item.talent_signed_at?'Confirmed':'Awaiting confirmation'}
            </p>
            <div className="flex gap-2">
              {canSign(item)&&<button disabled={!!busy} onClick={()=>submit('seal_sign',{seal_id:item.id})}
                className="min-h-10 rounded-full bg-[#0A13E6] px-4 text-[12px] font-semibold text-white disabled:opacity-50">Confirm this Seal</button>}
              {canCancel(item)&&<button disabled={!!busy} onClick={()=>submit('seal_cancel',{seal_id:item.id})}
                className="min-h-10 rounded-full px-4 text-[12px] font-semibold text-red-700 disabled:opacity-50">Cancel request</button>}
            </div>
          </article>)}
        </div>}
    </section>

    <section className="space-y-3">
      <h2 className="text-[16px] font-bold">Discovery review and appeals</h2>
      {!cases.length?<p className="text-[12px] text-black/50">No held or rejected Discovery cases linked to your account.</p>:
        <div className="divide-y divide-black/10">
          {cases.map(item=><article key={item.id} className="py-3 space-y-2">
            <p className="text-[12px] font-semibold">@{item.viewer_username} → @{item.talent_username} · {item.state}</p>
            <p className="text-[12px] text-black/65">{item.fraud_reason||'Evidence under review'}</p>
            {item.appeal_status?<p className="text-[11px] text-black/50">Appeal: {item.appeal_status}</p>:
              <>
                <textarea rows={2} maxLength={1000} value={appealNotes[item.id]||''}
                  onChange={e=>setAppealNotes(old=>({...old,[item.id]:e.target.value}))}
                  placeholder="Explain why this qualified Discovery was genuine (20–1,000 characters)…"
                  aria-label="Discovery appeal explanation" className="w-full rounded-xl border border-black/15 p-3 text-[12px]"/>
                <button type="button" disabled={!!busy} onClick={()=>appeal(item)}
                  className="min-h-10 rounded-full border border-black/15 px-4 text-[12px] font-semibold disabled:opacity-50">Submit appeal</button>
              </>}
          </article>)}
        </div>}
    </section>

    <section aria-label="Milestone help topics and notes" className="border-t border-black/10 pt-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-bold">Explanatory notes &amp; milestone rules</h2>
        <Link to="/help#orbit-evidence" className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#0A13E6] hover:underline">
          <CircleHelp size={15}/>Open Help &amp; Guides
        </Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {MILESTONE_EXPLANATORY_TOPICS.map(topic=><article key={topic.id} className="rounded-xl border border-black/10 bg-white p-4 space-y-1.5">
          <h3 className="text-[13px] font-black text-[#111837]">{topic.title}</h3>
          <p className="text-[12px] leading-relaxed text-black/65">{topic.body}</p>
        </article>)}
      </div>
    </section>
  </div>
}
