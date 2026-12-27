import {useEffect,useRef,useState} from 'react'
import {ChevronLeft,ChevronRight,ImageOff,Play,X} from 'lucide-react'
import {cldImage,cldVideo,cldVideoPoster} from '../lib/cloudinary.js'
import {isVideoSaved,offlineVideoUrl,saveVideo} from '../lib/offlineVideo.js'

function VibesTile({item,index,total,owner,onOpen}){
  const [failed,setFailed]=useState(false)
  const isVideo=item.type==='video'
  const poster=isVideo?(item.poster_url||cldVideoPoster(item.url,{w:700,h:500})):''
  const imageSrc=!isVideo?(cldImage(item.url,{w:900,crop:total===1?'limit':'fill',h:total===1?undefined:520})||item.url):''
  const single=total===1

  return (
    <button
      type="button"
      onClick={()=>onOpen(index)}
      aria-label={`Preview all ${total} attachments, starting with item ${index+1}`}
      className={`relative min-w-0 overflow-hidden bg-[#14192A] text-left ${single?'flex items-center justify-center':'h-[170px] sm:h-[220px]'}`}
    >
      {failed ? (
        <div className={`flex w-full items-center justify-center gap-1.5 bg-[#EFEBE3] text-xs font-medium text-black/45 ${single?'h-[200px]':'h-full'}`}>
          <ImageOff size={18} aria-hidden="true"/>
          <span>Media unavailable</span>
        </div>
      ) : isVideo ? (
        poster ? (
          <img
            loading="lazy"
            src={poster}
            alt={`Video ${index+1} by ${owner}`}
            referrerPolicy="no-referrer"
            onError={()=>setFailed(true)}
            className={`w-full ${single?'max-h-[460px] object-contain bg-black':'h-full object-cover'}`}
          />
        ) : (
          <video
            src={`${item.url}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            onError={()=>setFailed(true)}
            className={`w-full ${single?'max-h-[460px] object-contain bg-black':'h-full object-cover'}`}
          />
        )
      ) : (
        <img
          loading="lazy"
          src={imageSrc}
          alt={`Image ${index+1} by ${owner}`}
          referrerPolicy="no-referrer"
          onError={()=>setFailed(true)}
          className={`w-full ${single?'max-h-[460px] object-contain bg-[#F3EFE7]':'h-full object-cover'}`}
        />
      )}
      {isVideo&&(
        <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
          <Play size={11} fill="currentColor" aria-hidden="true"/> Video
        </span>
      )}
      {index===3&&total>4&&(
        <span className="absolute inset-0 grid place-items-center bg-black/60 text-2xl font-bold text-white">+{total-4}</span>
      )}
    </button>
  )
}

// Opening any attachment gives a single gallery for the entire post. Videos
// only load their first bytes when opened, preserving mobile data.
export default function VibesMediaGallery({media=[],owner='subscriber',onShareVideo,sharing=false}){
  const [active,setActive]=useState(null)
  const [viewerFailed,setViewerFailed]=useState(false)
  const [offlineSaved,setOfflineSaved]=useState(false)
  const [saving,setSaving]=useState(false)
  const [saveError,setSaveError]=useState('')
  const closeRef=useRef(null)
  const previousFocus=useRef(null)
  const startTouch=useRef(null)
  const current=active==null?null:media[active]

  useEffect(()=>{
    setViewerFailed(false)
  },[active,current?.url])

  useEffect(()=>{
    let valid=true
    setOfflineSaved(false)
    setSaveError('')
    if(current?.type==='video')isVideoSaved(current.url).then(result=>{
      if(valid)setOfflineSaved(result)
    }).catch(()=>{})
    return()=>{valid=false}
  },[current?.url])
  async function downloadOffline(){
    if(saving||!current)return
    setSaving(true);setSaveError('')
    try{await saveVideo(current.url);setOfflineSaved(true)}
    catch(error){setSaveError(error.message||'Could not save this video.')}
    finally{setSaving(false)}
  }

  useEffect(()=>{
    if(active===null)return undefined
    const key=e=>{
      if(e.key==='Escape')setActive(null)
      if(e.key==='ArrowLeft')setActive(i=>(i+media.length-1)%media.length)
      if(e.key==='ArrowRight')setActive(i=>(i+1)%media.length)
    }
    window.addEventListener('keydown',key)
    document.body.style.overflow='hidden'
    closeRef.current?.focus()
    return()=>{window.removeEventListener('keydown',key);document.body.style.overflow='';previousFocus.current?.focus?.()}
  },[active!==null,media.length])
  if(!Array.isArray(media)||!media.length)return null
  const open=i=>{previousFocus.current=document.activeElement;setActive(i)}
  return <>
    <div className={`mt-3 grid gap-1 overflow-hidden rounded-xl border border-black/10 ${media.length>1?'grid-cols-2':'grid-cols-1'}`}>
      {media.slice(0,4).map((item,i)=>(
        <VibesTile key={item.public_id||item.url||i} item={item} index={i} total={media.length} owner={owner} onOpen={open}/>
      ))}
    </div>
    {current&&<div role="presentation" onClick={()=>setActive(null)}
      className="fixed inset-0 z-[100] flex flex-col bg-black/95 p-3 text-white sm:p-5">
      <div role="dialog" aria-modal="true" aria-label={`Media gallery for ${owner}`}
        onClick={e=>e.stopPropagation()} className="flex min-h-0 flex-1 flex-col gap-3">
        <header className="flex shrink-0 items-center justify-between gap-3">
          <p className="text-sm font-bold">{owner} · {active+1} of {media.length}</p>
          <button type="button" ref={closeRef} onClick={()=>setActive(null)}
            aria-label="Close gallery" className="grid h-11 w-11 place-items-center rounded-full bg-white/15 hover:bg-white/25"><X/></button>
        </header>
        <div className="relative flex min-h-0 flex-1 items-center justify-center"
          onTouchStart={e=>{startTouch.current=e.touches[0]?.clientX}}
          onTouchEnd={e=>{if(startTouch.current==null)return;const delta=e.changedTouches[0]?.clientX-startTouch.current;startTouch.current=null;if(Math.abs(delta)>60)setActive(i=>(i+(delta<0?1:media.length-1))%media.length)}}>
          {viewerFailed ? (
            <div className="flex flex-col items-center gap-2 text-white/65">
              <ImageOff size={32} aria-hidden="true"/>
              <p className="text-sm font-semibold">This media couldn&rsquo;t be loaded.</p>
            </div>
          ) : current.type==='video' ? (
            <video
              key={current.public_id||active}
              src={offlineSaved?offlineVideoUrl(current.url):(cldVideo(current.url,{w:1080})||current.url)}
              poster={current.poster_url||cldVideoPoster(current.url,{w:1080,crop:'limit'})||undefined}
              controls
              playsInline
              preload="metadata"
              onError={()=>setViewerFailed(true)}
              className="max-h-full max-w-full rounded-lg bg-black object-contain"
            />
          ) : (
            <img
              key={current.public_id||active}
              src={cldImage(current.url,{w:1400,crop:'limit'})||current.url}
              alt={`Attachment ${active+1}`}
              referrerPolicy="no-referrer"
              onError={()=>setViewerFailed(true)}
              className="max-h-full max-w-full rounded-lg object-contain"
            />
          )}
          {media.length>1&&<><button type="button" aria-label="Previous media" onClick={()=>setActive(i=>(i+media.length-1)%media.length)}
            className="absolute left-0 top-1/2 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full bg-black/70 hover:bg-black"><ChevronLeft/></button>
            <button type="button" aria-label="Next media" onClick={()=>setActive(i=>(i+1)%media.length)}
            className="absolute right-0 top-1/2 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full bg-black/70 hover:bg-black"><ChevronRight/></button></>}
        </div>
        {current.type==='video'&&<div className="flex shrink-0 flex-wrap items-center justify-center gap-3 text-[12px]">
          {onShareVideo&&<button type="button" disabled={sharing} onClick={()=>onShareVideo(current)}
            className="min-h-10 rounded-full border border-amber-300 px-4 font-bold disabled:opacity-50">
            {sharing?'Branding video…':'Share video with signed Niche Card QR'}
          </button>}
          <button type="button" disabled={saving||offlineSaved} onClick={downloadOffline}
            className="min-h-10 rounded-full border border-white/40 px-4 font-bold disabled:opacity-60">
            {offlineSaved?'Saved for offline playback':saving?'Saving video…':'Save video offline'}
          </button>
          <span className="text-white/60">Up to 5 saved videos · 24MB each</span>
          {saveError&&<span role="alert" className="text-amber-300">{saveError}</span>}
        </div>}
        {media.length>1&&<div className="flex shrink-0 justify-center gap-2 overflow-x-auto pb-2" aria-label="All attachments">
          {media.map((item,i)=>{
            const thumb=item.type==='video'
              ? (item.poster_url||cldVideoPoster(item.url,{w:128,h:128}))
              : (cldImage(item.url,{w:128,h:128})||item.url)
            return <button type="button" key={item.public_id||i}
              aria-label={`Open media ${i+1}`} aria-current={active===i}
              onClick={()=>setActive(i)} className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 bg-white/10 ${active===i?'border-white':'border-transparent opacity-60 hover:opacity-90'}`}>
              {thumb ? (
                <img alt="" className="h-full w-full object-cover" loading="lazy" referrerPolicy="no-referrer"
                  onError={e=>{e.currentTarget.style.display='none'}} src={thumb}/>
              ) : (
                <span className="grid h-full w-full place-items-center text-white/80">
                  {item.type==='video'?<Play size={14} fill="currentColor"/>:<span className="text-[10px] font-bold">{i+1}</span>}
                </span>
              )}
            </button>
          })}
        </div>}
      </div>
    </div>}
  </>
}
