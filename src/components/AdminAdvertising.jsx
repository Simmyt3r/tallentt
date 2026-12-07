import {useEffect,useState} from 'react'
import {api} from '../lib/api.js'
import AdminAdSettlementReview from './AdminAdSettlementReview.jsx'
import AdminAdPilotReadiness from './AdminAdPilotReadiness.jsx'

const sections=[
  {kind:'advertiser',key:'advertisers',heading:'Advertiser verification'},
  {kind:'creative',key:'creatives',heading:'Creative moderation'},
  {kind:'campaign',key:'campaigns',heading:'Campaign editorial review'}
]
export default function AdminAdvertising(){
  const [queue,setQueue]=useState(null)
  const [liveAdsData,setLiveAdsData]=useState(null)
  const [liveAdForm,setLiveAdForm]=useState({
    sponsor_name:'',
    title:'',
    media_type:'video',
    media_url:'',
    duration_seconds:'15',
    click_url:'',
    caption:'',
  })
  const [removalReason,setRemovalReason]=useState({})
  const [busy,setBusy]=useState('')
  const [reason,setReason]=useState({})
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  async function refresh(){
    setError('')
    try{
      const [editorial,liveAds]=await Promise.all([api.getAdReviewQueue(),api.getAdminLiveAds()])
      setQueue(editorial)
      setLiveAdsData(liveAds)
    }catch(e){setError(e.message)}
  }
  useEffect(()=>{refresh()},[])
  async function decide(kind,id,decision){
    if(busy)return
    if(decision==='rejected'&&(!reason[id]||reason[id].trim().length<8)){setError('A reason of at least 8 characters is required for rejection.');return}
    setBusy(id);setError('');setNotice('')
    try{
      await api.adminAdReview({kind,id,decision,note:reason[id]||''})
      setNotice(kind+' '+decision+'. This is editorial approval only; billing remains disabled.')
      await refresh()
    }catch(e){setError(e.message||'Could not review this item.')}
    finally{setBusy('')}
  }
  async function createLiveAd(e){
    e.preventDefault()
    if(busy)return
    setBusy('create-live-ad');setError('');setNotice('')
    try{
      await api.upsertAdminLiveAd({
        sponsor_name:liveAdForm.sponsor_name,
        title:liveAdForm.title,
        media_type:liveAdForm.media_type,
        media_url:liveAdForm.media_url,
        duration_seconds:Number(liveAdForm.duration_seconds),
        click_url:liveAdForm.click_url.trim()||undefined,
        caption:liveAdForm.caption.trim(),
      })
      setLiveAdForm({sponsor_name:'',title:'',media_type:'video',media_url:'',duration_seconds:'15',click_url:'',caption:''})
      setNotice('Live session advert added to fair rotation (max 15s, skippable after 5s).')
      await refresh()
    }catch(err){setError(err.message||'Could not save Live advert.')}
    finally{setBusy('')}
  }
  async function toggleRemoval(ad){
    if(busy)return
    const nextRemoved=!ad.temporarily_removed
    const note=(removalReason[ad.id]||'').trim()
    if(nextRemoved && note.length<5){
      setError('Enter a brief reason (5+ characters) before temporarily removing a Live advert.')
      return
    }
    setBusy(ad.id);setError('');setNotice('')
    try{
      await api.toggleAdminLiveAdRemoval({
        ad_unit_id:ad.id,
        temporarily_removed:nextRemoved,
        reason:nextRemoved?note:undefined,
      })
      setNotice(nextRemoved?'Advert temporarily removed from Live rotation.':'Advert restored to Live rotation.')
      await refresh()
    }catch(err){setError(err.message||'Could not update Live advert status.')}
    finally{setBusy('')}
  }
  async function runRetentionCleanup(){
    if(busy)return
    setBusy('retention-cleanup');setError('');setNotice('')
    try{
      const result=await api.runAdminLiveRetentionCleanup()
      setNotice(`7-day replay retention cleanup complete (${result.purged_count||0} expired replays cleared; exports and Bento clips preserved).`)
      await refresh()
    }catch(err){setError(err.message||'Could not run retention cleanup.')}
    finally{setBusy('')}
  }
  return <div className="space-y-6 p-4" aria-label="Advertising editorial review">
    <div><h2 className="text-lg font-black">Advertiser & Campaign Review</h2>
      <p className="text-xs text-black/60">Review identity, campaign content, Live session adverts (max 15s, skippable after 5s), and 7-day replay retention.</p></div>
    <button type="button" onClick={refresh} className="min-h-10 rounded-full border px-4 text-xs font-bold">Refresh queue</button>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-700">{error}</p>}
    {notice&&<p role="status" className="rounded-lg bg-blue-50 p-3 text-xs text-blue-800">{notice}</p>}
    {!queue&&!error&&<p role="status" className="text-xs">Loading advertising reviews…</p>}
    <AdminAdPilotReadiness/>
    <AdminAdSettlementReview/>

    <section aria-label="Live session advertising and retention" className="space-y-4 rounded-2xl border border-black/15 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-black">Live Session Adverts &amp; 7-Day Replay Retention</h3>
          <p className="text-xs text-black/60">Maximum 1 advert per Live session, max 15 seconds, skippable strictly after 5 seconds, fair rotation &amp; temporary removal.</p>
        </div>
        <button type="button" disabled={busy!==''} onClick={runRetentionCleanup}
          className="min-h-10 rounded-full border border-black/20 px-4 text-xs font-bold hover:border-black disabled:opacity-50">
          {busy==='retention-cleanup'?'Cleaning…':'Run 7-day retention cleanup'}
        </button>
      </div>

      {liveAdsData?.installed === false ? (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          Apply the Live Retention &amp; Advertising migration (live-retention-ads-2026-12) in Database Migrations to manage Live session adverts.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {[
              ['Active 7d Replays', liveAdsData?.retention?.active_replays ?? 0],
              ['Purged Replays', liveAdsData?.retention?.purged_replays ?? 0],
              ['External Exports', liveAdsData?.retention?.exported_streams ?? 0],
              ['Permanent Bento Clips', liveAdsData?.retention?.permanent_bento_clips ?? 0],
            ].map(([label, val]) => (
              <div key={label} className="rounded-xl border border-black/10 bg-[#F7F3EB] p-3">
                <p className="text-[11px] font-semibold text-black/60">{label}</p>
                <p className="mt-1 text-base font-black tabular-nums">{val}</p>
              </div>
            ))}
          </div>

          <form onSubmit={createLiveAd} className="grid sm:grid-cols-2 gap-3 rounded-xl border border-black/10 p-3.5 text-xs">
            <h4 className="sm:col-span-2 font-black text-black">Add Live Session Advert</h4>
            <label className="font-semibold">Sponsor name
              <input required minLength={2} maxLength={180} value={liveAdForm.sponsor_name}
                onChange={e=>setLiveAdForm(p=>({...p,sponsor_name:e.target.value}))}
                placeholder="e.g. Lagos Audio Labs" className="mt-1 w-full rounded-lg border px-3 py-2 text-xs"/>
            </label>
            <label className="font-semibold">Advert title
              <input required minLength={2} maxLength={180} value={liveAdForm.title}
                onChange={e=>setLiveAdForm(p=>({...p,title:e.target.value}))}
                placeholder="e.g. Studio Mic Drop" className="mt-1 w-full rounded-lg border px-3 py-2 text-xs"/>
            </label>
            <label className="font-semibold">Media URL (HTTPS)
              <input required type="url" value={liveAdForm.media_url}
                onChange={e=>setLiveAdForm(p=>({...p,media_url:e.target.value}))}
                placeholder="https://…" className="mt-1 w-full rounded-lg border px-3 py-2 text-xs"/>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="font-semibold">Type
                <select value={liveAdForm.media_type} onChange={e=>setLiveAdForm(p=>({...p,media_type:e.target.value}))}
                  className="mt-1 w-full rounded-lg border bg-white px-2 py-2 text-xs">
                  <option value="video">Video</option>
                  <option value="image">Image</option>
                </select>
              </label>
              <label className="font-semibold">Duration (1–15s)
                <input required type="number" min={1} max={15} value={liveAdForm.duration_seconds}
                  onChange={e=>setLiveAdForm(p=>({...p,duration_seconds:e.target.value}))}
                  className="mt-1 w-full rounded-lg border px-2 py-2 text-xs tabular-nums"/>
              </label>
            </div>
            <label className="font-semibold">Destination URL (optional)
              <input type="url" value={liveAdForm.click_url}
                onChange={e=>setLiveAdForm(p=>({...p,click_url:e.target.value}))}
                placeholder="https://…" className="mt-1 w-full rounded-lg border px-3 py-2 text-xs"/>
            </label>
            <label className="font-semibold">Caption (optional)
              <input maxLength={300} value={liveAdForm.caption}
                onChange={e=>setLiveAdForm(p=>({...p,caption:e.target.value}))}
                placeholder="Skippable after 5s" className="mt-1 w-full rounded-lg border px-3 py-2 text-xs"/>
            </label>
            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-black/55">Policy enforced: max 15s duration · skip after 5s · max 1 ad per Live session.</span>
              <button type="submit" disabled={busy!==''}
                className="min-h-10 rounded-full bg-[#0A13E6] px-4 text-xs font-bold text-white disabled:opacity-50">
                {busy==='create-live-ad'?'Saving…':'Add Live advert'}
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            {(liveAdsData?.ads||[]).length===0 ? (
              <p className="text-xs text-black/50">No Live session adverts configured yet.</p>
            ) : liveAdsData.ads.map(ad=>(
              <article key={ad.id} className="rounded-xl border border-black/10 p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-sm">{ad.title}</p>
                    <p className="text-black/60">
                      {ad.sponsor_name} · {ad.duration_seconds}s · skip after {ad.skip_after_seconds}s · {ad.temporarily_removed ? 'Temporarily removed' : ad.active ? 'In rotation' : 'Paused'}
                    </p>
                  </div>
                  <div className="text-right tabular-nums text-[11px] font-semibold text-black/65">
                    {ad.serve_count} served · {ad.session_impressions} sessions · {ad.skips_count} skipped · {ad.completions_count} completed
                  </div>
                </div>
                {ad.temporarily_removed && ad.removed_reason && (
                  <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                    Removed: {ad.removed_reason}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {!ad.temporarily_removed && (
                    <input
                      type="text"
                      value={removalReason[ad.id]||''}
                      onChange={e=>setRemovalReason(p=>({...p,[ad.id]:e.target.value}))}
                      placeholder="Temporary removal reason (5+ chars)"
                      className="h-9 flex-1 min-w-[200px] rounded-lg border border-black/20 px-3 text-xs"
                    />
                  )}
                  <button
                    type="button"
                    disabled={busy!==''}
                    onClick={()=>toggleRemoval(ad)}
                    className={`min-h-9 rounded-full px-4 font-bold disabled:opacity-50 ${
                      ad.temporarily_removed
                        ? 'bg-black text-white'
                        : 'border border-red-300 text-red-700 hover:bg-red-50'
                    }`}
                  >
                    {ad.temporarily_removed ? 'Restore advert' : 'Temporarily remove'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>

    {sections.map(section=><section key={section.kind} className="space-y-3">
      <h3 className="text-sm font-black">{section.heading}</h3>
      {(queue?.[section.key]||[]).length===0?<p className="text-xs text-black/50">No pending items.</p>:queue[section.key].map(item=><article key={item.id} className="space-y-2 rounded-xl border border-black/10 bg-white p-4">
        <div><p className="break-words text-sm font-bold">{item.legal_name||item.title||item.campaign_title}</p>
          <p className="text-xs text-black/50">{item.owner_username||item.media_type||'Campaign'} · {item.id.slice(0,8)}</p></div>
        {item.media_url&&<div className="overflow-hidden rounded-lg bg-zinc-100">
          {item.media_type==='image'?<img src={item.media_url} alt={item.caption||'Pending advertising image'} loading="lazy" className="max-h-52 w-full object-contain"/>:
            <video src={item.media_url} controls playsInline preload="metadata" className="max-h-52 w-full object-contain"/>}
          {item.caption&&<p className="p-2 text-xs">{item.caption}</p>}
        </div>}
        {section.kind==='campaign'&&<p className="text-xs text-black/50">Location: {item.target_location||'Any'} · Category: {item.target_work_type||'Any'} · Approved creatives: {item.approved_creatives}</p>}
        <label className="block text-xs font-semibold">Review note
          <textarea value={reason[item.id]||''} maxLength={1000} onChange={e=>setReason(prev=>({...prev,[item.id]:e.target.value}))}
            placeholder="Required for rejection; explain policy or evidence concerns" className="mt-1 block w-full rounded-lg border px-3 py-2 text-sm" rows={2}/></label>
        <div className="flex gap-2">
          <button type="button" disabled={busy!==''} onClick={()=>decide(section.kind,item.id,'approved')}
            className="min-h-10 rounded-full bg-[#0A13E6] px-4 text-xs font-bold text-white disabled:opacity-50">Approve</button>
          <button type="button" disabled={busy!==''} onClick={()=>decide(section.kind,item.id,'rejected')}
            className="min-h-10 rounded-full border border-red-200 px-4 text-xs font-bold text-red-700 disabled:opacity-50">Reject</button>
        </div>
      </article>)}
    </section>)}
  </div>
}
