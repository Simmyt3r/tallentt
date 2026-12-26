import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ThumbsUp, ImagePlus, MessageCircle, Send, Flag, Share2, X, RefreshCw } from 'lucide-react'
import EntryActions from '../components/EntryActions.jsx'
import VibesMediaGallery from '../components/VibesMediaGallery.jsx'
import VibesLikersDialog from '../components/VibesLikersDialog.jsx'
import VibesShareDialog from '../components/VibesShareDialog.jsx'
import VibesReportDialog from '../components/VibesReportDialog.jsx'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import PremiumDiscoveryStrip from '../components/PremiumDiscoveryStrip.jsx'
import ContextualMatchesRail from '../components/ContextualMatchesRail.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { api, uploadVibePhoto } from '../lib/api.js'
import { compressImageFile } from '../lib/media.js'
import { cldImage } from '../lib/cloudinary.js'
import { shareSignedWorkPassVideo } from '../lib/workPassVideoShare.js'
import { formatEngagementCount } from '../lib/engagementCount.js'

// Retain the actual loaded feed, pagination and anchor before opening comments.
// This is intentionally in-memory and disappears when the tab reloads/logs out.
let feedReturnSnapshot=null
function updateSavedFeedPosts(transform){
  if(!feedReturnSnapshot?.feedPages)return
  for(const mode of ['for_you','keeping_up']){
    const page=feedReturnSnapshot.feedPages[mode]
    if(page)feedReturnSnapshot.feedPages[mode]={...page,posts:transform(page.posts||[])}
  }
}
export function updateVibeReturnSnapshot(postId,patch){
  updateSavedFeedPosts(posts=>posts.map(item=>item.id===postId?{...item,...patch}:item))
}
export function discardVibeReturnSnapshot(postId){
  updateSavedFeedPosts(posts=>posts.filter(item=>item.id!==postId))
}
const MAX_PHOTOS = 10
const MAX_POST_BYTES = 80 * 1024 * 1024
const MAX_POST_CHARS = 10000
const dateText = value => {
  try { return new Date(value).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}) }
  catch { return '' }
}

function Avatar({user,size=40}) {
  const image=user.avatar_url || user.avatarUrl
  return <span className="relative grid shrink-0 place-items-center rounded-full bg-[#0A13E6] text-white font-bold"
    style={{width:size,height:size}}>
    {image ? <img src={cldImage(image,{w:size*2,h:size*2})} alt="" className="h-full w-full rounded-full object-cover" /> :
      String(user.full_name||user.fullName||user.username||'U').slice(0,1).toUpperCase()}
    {user.is_online&&<span aria-label="Online" title="Online" className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-green-500"/>}
  </span>
}

function Identity({user}) {
  return <Link to={`/profile/${encodeURIComponent(user.username || '')}`}
    className="min-w-0 flex items-center gap-2.5 group">
    <Avatar user={user} />
    <span className="min-w-0 block">
      <span className="block truncate text-[13px] font-black group-hover:underline">{user.full_name||user.username}</span>
      <span className="block truncate text-[11px] text-black/50">{'^'+String(user.username||'').replace(/^[@^]+/,'')}</span>
    </span>
  </Link>
}


export function VibeCard({post,me,onChange,onDeleted,onOpenComments,commentsPage=false}) {
  const navigate=useNavigate()
  function openComments(){
    if(commentsPage){
      document.getElementById('vibe-reply-'+post.id)?.focus()
      return
    }
    if(onOpenComments){onOpenComments(post.id);return}
    navigate('/vibes/'+encodeURIComponent(post.id)+'/comments')
  }
  const [showLikers,setShowLikers]=useState(false)
  const [showShare,setShowShare]=useState(false)
  const [showReport,setShowReport]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [reported,setReported]=useState(()=>Boolean(post.reported_by_me))
  const [editingPost,setEditingPost]=useState(false)
  const [editBody,setEditBody]=useState(post.body||'')
  const [exporting,setExporting]=useState(false)
  const [exportProgress,setExportProgress]=useState(0)
  useEffect(()=>{
    if(typeof post.reported_by_me==='boolean')setReported(post.reported_by_me)
  },[post.id,post.reported_by_me])
  async function like() {
    if(busy)return
    setBusy(true)
    try { const data=await api.vibeAction({action:'like',post_id:post.id})
      onChange(post.id,{likes:data.likes,liked_by_me:data.liked})
    } catch(err){setError(err.message||'Could not update like.')}
    finally {setBusy(false)}
  }
  async function remove() {
    if(!window.confirm('Delete this Vibe and its replies?'))return
    setBusy(true)
    try{await api.vibeAction({action:'delete',post_id:post.id});onDeleted(post.id)}
    catch(err){setError(err.message||'Could not delete post.');setBusy(false)}
  }
  async function savePost(){
    setBusy(true);setError('')
    try{
      await api.vibeAction({action:'edit_post',post_id:post.id,text:editBody})
      onChange(post.id,{body:editBody.trim(),edited_at:new Date().toISOString()})
      setEditingPost(false)
    }catch(err){setError(err.message||'Could not edit post.')}
    finally{setBusy(false)}
  }
  function handleFlagClick() {
    if(reported){
      setReported(false)
      setShowReport(false)
      onChange(post.id,{reported_by_me:false})
      api.vibeAction({action:'unreport',post_id:post.id}).catch(()=>{})
      return
    }
    setReported(true)
    onChange(post.id,{reported_by_me:true})
    setShowReport(true)
  }
  async function submitReport(reason) {
    await api.vibeAction({action:'report',post_id:post.id,reason})
    setReported(true)
    onChange(post.id,{reported_by_me:true})
  }
  async function share(media = null) {
    // Post sharing always opens the share sheet. Video sharing from the
    // media gallery is a separate branded-video export workflow.
    if(!media || media.type!=='video') {
      setShowShare(true)
      return
    }
    if(!media.url||exporting)return
    setExporting(true);setExportProgress(0);setError('')
    try {
      const outcome=await shareSignedWorkPassVideo({url:media.url,username:post.username,
        onProgress:setExportProgress})
      if(outcome==='downloaded')setError('Branded video saved. Share it from your downloads.')
    }catch(err){setError(err.message||'Could not export a branded clip.')}
    finally{setExporting(false)}
  }
  function recordShared({method}) {
    // A copied link, completed system share, or social destination launch
    // remains successful even if the share-counter migration is not installed.
    api.vibeAction({action:'share',post_id:post.id,method})
      .then(data=>{if(Number.isSafeInteger(data.shares))onChange(post.id,{shares:data.shares})})
      .catch(()=>{})
  }
  return <article className={commentsPage
    ? 'rounded-2xl border border-black/10 bg-white p-4 shadow-sm'
    : '-mx-4 sm:mx-0 rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-black/10 bg-white px-4 py-3.5 sm:p-4 shadow-none sm:shadow-sm'}
    aria-label={`Vibe by ${post.full_name||post.username}`}>
    <header className="flex items-center justify-between gap-2">
      <Identity user={post}/>
      <div className="flex items-center gap-1.5">
        {post.auto_engagement_type && (
          <span className="hidden sm:inline text-[10px] font-medium text-black/45">
            {post.auto_engagement_type} ·
          </span>
        )}
        <time className="text-[10px] text-black/40" dateTime={post.created_at}>{dateText(post.created_at)}</time>
        {post.author_id===me.id?<EntryActions label="Vibe" onEdit={()=>{setEditBody(post.body||'');setEditingPost(true)}} onDelete={remove}/>:
          <button type="button" onClick={handleFlagClick} aria-pressed={reported}
            title={reported?'Unflag Vibe':'Report Vibe'} aria-label={reported?'Unflag Vibe':'Report Vibe'}
            className={`grid h-9 w-9 place-items-center rounded-full ${reported?'text-red-600 bg-red-50/70 hover:bg-red-100':'text-black/40 hover:bg-black/5'}`}>
            <Flag size={17} fill={reported?'currentColor':'none'} aria-hidden="true"/></button>}
      </div>
    </header>
    {editingPost?<div className="mt-3 space-y-2"><textarea autoFocus rows={5} value={editBody} onChange={e=>setEditBody(e.target.value)} className="w-full resize-y rounded-xl border border-black/15 p-3 text-[13px]"/><div className="flex gap-2"><button type="button" disabled={busy||(!editBody.trim()&&!post.media?.length)} onClick={savePost} className="rounded-full bg-[#0A13E6] px-4 py-2 text-[12px] text-white">Save changes</button><button type="button" onClick={()=>setEditingPost(false)} className="text-[12px]">Cancel</button></div></div> : post.body&&<p className="mt-3 whitespace-pre-wrap break-words text-[14px] leading-relaxed">{post.body}{post.edited_at&&<span className="ml-1 text-[10px] text-black/40">(edited)</span>}</p>}
    <VibesMediaGallery media={post.media||[]} owner={post.full_name||post.username} onShareVideo={share} sharing={exporting}/>
    <div aria-label="Vibe actions" className="mt-2.5 grid grid-cols-3 gap-0.5 border-y border-black/10 py-0.5">
      <div className="flex min-h-10 items-center justify-center gap-0.5">
        <button type="button" onClick={()=>setShowLikers(true)}
          aria-label={`View people who liked this Vibe (${post.likes||0} likes)`}
          className="inline-flex min-h-9 items-center rounded-md px-1 text-[11px] font-bold tabular-nums text-black/60 hover:text-[#0A13E6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]">
          {formatEngagementCount(post.likes)}
        </button>
        <button type="button" onClick={like} disabled={busy} aria-pressed={post.liked_by_me}
          aria-label={post.liked_by_me?'Unlike Vibe':'Like Vibe'}
          className={`inline-flex min-h-10 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-semibold hover:bg-[#F7F3EB] ${post.liked_by_me?'text-[#0A13E6]':'text-black/55'}`}>
          <ThumbsUp size={15} fill={post.liked_by_me?'currentColor':'none'} aria-hidden="true"/> Like
        </button>
      </div>
      <div className="flex min-h-10 items-center justify-center gap-0.5">
        <button type="button" onClick={openComments}
          aria-label={`View comments (${post.replies||0})`}
          className="inline-flex min-h-9 items-center rounded-md px-1 text-[11px] font-bold tabular-nums text-black/60 hover:text-[#0A13E6]">
          {formatEngagementCount(post.replies)}
        </button>
        <button type="button" aria-label="Comment on Vibe"
          onClick={openComments}
          className="inline-flex min-h-10 items-center justify-center gap-1 rounded-lg px-1 text-[11px] font-semibold text-black/55 hover:bg-[#F7F3EB] sm:px-1.5">
          <MessageCircle size={15} aria-hidden="true"/> Comment
        </button>
      </div>
      <div className="flex min-h-10 items-center justify-center gap-0.5">
        <span aria-label={`${post.shares||0} shares`}
          className="inline-flex min-h-9 items-center px-1 text-[11px] font-bold tabular-nums text-black/60">
          {formatEngagementCount(post.shares)}
        </span>
        <button type="button" onClick={()=>share()} disabled={exporting}
          aria-label="Share Vibe"
          className="inline-flex min-h-10 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-semibold text-black/55 hover:bg-[#F7F3EB] disabled:opacity-50">
          <Share2 size={15} aria-hidden="true"/> Share
        </button>
      </div>
    </div>
    {error&&<p role="status" className="mt-2 text-[11px] text-black/60">{error}</p>}
    {showLikers&&<VibesLikersDialog post={post} onClose={()=>setShowLikers(false)}/>}
    {showShare&&<VibesShareDialog post={post} onClose={()=>setShowShare(false)} onShared={recordShared}/>}
    {showReport&&<VibesReportDialog post={post} onClose={()=>setShowReport(false)} onSubmit={submitReport}/>}

  </article>
}

export default function Vibes() {
  const {user}=useAuth()
  const navigate=useNavigate()
  const [returnSnapshot]=useState(()=>{const saved=feedReturnSnapshot;feedReturnSnapshot=null;return saved?.userId===user?.id?saved:null})
  const [params,setParams]=useSearchParams()
  const specific=params.get('post')||null
  const feedMode=!specific&&params.get('feed')==='keeping_up'?'keeping_up':'for_you'
  // Each feed retains its own page, cursor and search/version for switching tabs.
  const [feedPages,setFeedPages]=useState(()=>({
    for_you:{posts:[],cursor:null,search:'',loaded:false,version:0},
    keeping_up:{posts:[],cursor:null,search:'',loaded:false,version:0},
    ...(returnSnapshot?.feedPages||{}),
  }))
  const activePage=feedPages[feedMode]
  const posts=activePage.posts
  const cursor=activePage.cursor
  const [loading,setLoading]=useState(!returnSnapshot)
  const [pagingMode,setPagingMode]=useState(null)
  const paging=pagingMode===feedMode
  const [error,setError]=useState('')
  const [pagingError,setPagingError]=useState('')
  const [text,setText]=useState('')
  const [photos,setPhotos]=useState([])
  const [search,setSearch]=useState(()=>returnSnapshot?.search||'')
  const [serverSearch,setServerSearch]=useState(()=>returnSnapshot?.serverSearch||'')
  const photosRef=useRef([])
  const fileRef=useRef(null)
  const loadMoreRef=useRef(null)
  const olderRef=useRef(null)
  const [publishing,setPublishing]=useState(false)
  const [postError,setPostError]=useState('')
  const [feedTick,setFeedTick]=useState(0)
  const [reviewingPost,setReviewingPost]=useState(null)

  useEffect(()=>{const id=setTimeout(()=>setServerSearch(search.trim()),250);return()=>clearTimeout(id)},[search])
  useEffect(()=>{
    const focusComposer=()=>{
      const input=document.getElementById('vibe-text')
      if(input){
        input.scrollIntoView({behavior:'smooth',block:'center'})
        input.focus()
      }
    }
    if(params.get('compose')==='1'){
      requestAnimationFrame(focusComposer)
      setParams(previous=>{
        const next=new URLSearchParams(previous)
        next.delete('compose')
        return next
      },{replace:true})
    }
    window.addEventListener('chombutar:focus-vibe-composer',focusComposer)
    return()=>window.removeEventListener('chombutar:focus-vibe-composer',focusComposer)
  },[params,setParams])
  useLayoutEffect(()=>{
    if(!returnSnapshot||specific||returnSnapshot.feedMode!==feedMode)return undefined
    let raf=0
    raf=requestAnimationFrame(()=>{
      const anchor=document.getElementById('vibe-feed-'+returnSnapshot.anchorId)
      if(anchor){
        const relative=anchor.getBoundingClientRect().top-returnSnapshot.anchorOffset
        window.scrollTo({top:Math.max(0,window.scrollY+relative),behavior:'instant'})
      }else window.scrollTo({top:returnSnapshot.scrollY,behavior:'instant'})
    })
    return()=>cancelAnimationFrame(raf)
  },[returnSnapshot,specific,feedMode])
  function openFeedComments(postId){
    const anchor=document.getElementById('vibe-feed-'+postId)
    feedReturnSnapshot={userId:user?.id,feedPages,feedMode,search,serverSearch,scrollY:window.scrollY,
      anchorId:postId,anchorOffset:anchor?.getBoundingClientRect()?.top??0}
    navigate('/vibes/'+encodeURIComponent(postId)+'/comments',{state:{fromVibesFeed:true}})
  }
  useEffect(()=>{
    if(!reviewingPost)return undefined
    let cancelled=false
    let attempts=0
    const interval=setInterval(async()=>{
      if(++attempts>7){clearInterval(interval);return}
      try{
        const result=await api.getVibeModerationStatus(reviewingPost)
        if(cancelled)return
        if(result.status==='visible'){
          clearInterval(interval)
          setReviewingPost(null)
          setPostError('Your media passed automated screening and is now published.')
          setFeedTick(t=>t+1)
        }
      }catch{/* Review queue is still available if screening is temporarily offline. */}
    },12000)
    return()=>{cancelled=true;clearInterval(interval)}
  },[reviewingPost])
  useEffect(()=>{photosRef.current=photos},[photos])
  useEffect(()=>()=>photosRef.current.forEach(item=>URL.revokeObjectURL(item.preview)),[])
  useEffect(()=>{
    const cached=feedPages[feedMode]
    if(!specific&&cached.loaded&&cached.search===serverSearch&&cached.version===feedTick){
      setLoading(false);setError('')
      return undefined
    }
    let cancelled=false
    setLoading(true);setError('')
    api.getVibes(null,specific,serverSearch,feedMode).then(data=>{
      if(cancelled)return
      setFeedPages(current=>({...current,[feedMode]:{
        posts:data.posts||[],cursor:data.nextCursor||null,loaded:true,
        search:serverSearch,version:feedTick,
      }}))
    }).catch(err=>{if(!cancelled)setError(err.message||'Could not load Vibes.')})
      .finally(()=>{if(!cancelled)setLoading(false)})
    return()=>{cancelled=true}
  },[specific,feedTick,serverSearch,feedMode])

  function chooseFeed(next){
    if(next===feedMode)return
    setParams(previous=>{
      const updated=new URLSearchParams(previous)
      if(next==='keeping_up')updated.set('feed','keeping_up')
      else updated.delete('feed')
      updated.delete('post')
      return updated
    })
  }

  function choosePhotos(e) {
    const files=[...e.target.files||[]]
    e.target.value=''
    if(!files.length)return
    // The ten-attachment database quota still applies, but is no longer a
    // visible counter in the composer. Explain it only when reached.
    if(photos.length+files.length>MAX_PHOTOS) {
      setPostError('This post has reached its attachment limit. Publish it before adding more media.');return
    }
    const total=[...photos.map(item=>item.file),...files].reduce((sum,file)=>sum+file.size,0)
    if(total>MAX_POST_BYTES){
      setPostError('Choose up to 80 MB total media per post. Compress large videos or use another post.');return
    }
    for(const file of files) {
      if(!( ['image/jpeg','image/png','image/webp'].includes(file.type)&&file.size<=8*1024*1024 || ['video/mp4','video/webm','video/quicktime'].includes(file.type)&&file.size<=20*1024*1024 )||!file.size){
        setPostError('Choose a photo up to 8MB or a video up to 20MB.');return
      }
    }
    setPostError('')
    setPhotos(current=>[...current,...files.map(file=>({
      file,id:crypto.randomUUID(),preview:URL.createObjectURL(file),
    }))])
  }

  async function publish(e) {
    e.preventDefault()
    if(publishing||(!text.trim()&&!photos.length)||textLimitExceeded)return
    setPublishing(true);setPostError('')
    try {
      // Signed media uploads may run concurrently, but with a low ceiling to
      // avoid saturating subscribers' connections on mobile data.
      const uploads=new Array(photos.length)
      let next=0
      await Promise.all(Array.from({length:Math.min(3,photos.length)},async()=>{
        while(next<photos.length){
          const index=next++
          const item=photos[index]
          const file=item.file.type.startsWith('image/')
            ? await compressImageFile(item.file) : item.file
          uploads[index]=await uploadVibePhoto(file)
        }
      }))
      const result=await api.publishVibe(text.trim(),uploads)
      if(result.pending_review){
        setReviewingPost(result.id)
        setPostError('Safety screening is checking this upload. Uncertain content is flagged for review; approved content appears automatically.')
      }
      photos.forEach(item=>URL.revokeObjectURL(item.preview))
      setPhotos([]);setText('')
      setFeedTick(current=>current+1)
    } catch(err){setPostError(err.message||'Could not publish this Vibe.')}
    finally{setPublishing(false)}
  }
  async function older(){
    if(!cursor||paging||loading)return
    const mode=feedMode,queryText=serverSearch,pageVersion=feedTick
    setPagingMode(mode)
    setPagingError('')
    try{
      const data=await api.getVibes(cursor,null,queryText,mode)
      setFeedPages(current=>{
        const page=current[mode]
        // A late page response must not overwrite another search or a refreshed list.
        if(page.search!==queryText||page.version!==pageVersion||page.cursor!==cursor)return current
        return {...current,[mode]:{...page,
          posts:[...page.posts,...(data.posts||[]).filter(item=>!page.posts.some(p=>p.id===item.id))],
          cursor:data.nextCursor||null,
        }}
      })
    }catch(err){if(mode===feedMode)setPagingError(err.message||'Could not load more Vibes.')}
    finally{setPagingMode(current=>current===mode?null:current)}
  }
  olderRef.current=older
  const updateCachedPosts=transform=>setFeedPages(current=>Object.fromEntries(
    Object.entries(current).map(([key,page])=>[key,{...page,posts:transform(page.posts)}])
  ))
  const change=(id,patch)=>updateCachedPosts(items=>items.map(p=>p.id===id?{...p,...patch}:p))
  const textLimitExceeded = text.length > MAX_POST_CHARS
  const feedReady=activePage.loaded&&activePage.search===serverSearch&&activePage.version===feedTick
  const visible=feedReady&&!loading&&!error

  useEffect(()=>{
    if(!visible||!cursor||specific||paging)return undefined
    const node=loadMoreRef.current
    if(!node)return undefined
    const checkNearBottom=()=>{
      const rect=node.getBoundingClientRect()
      if(rect.top<=window.innerHeight+450)olderRef.current?.()
    }
    let observer
    if(typeof IntersectionObserver==='function'){
      observer=new IntersectionObserver(entries=>{
        if(entries.some(entry=>entry.isIntersecting))olderRef.current?.()
      },{rootMargin:'450px 0px'})
      observer.observe(node)
    }
    window.addEventListener('scroll',checkNearBottom,{passive:true})
    document.body.addEventListener('scroll',checkNearBottom,{passive:true})
    const raf=requestAnimationFrame(checkNearBottom)
    return()=>{
      cancelAnimationFrame(raf)
      observer?.disconnect()
      window.removeEventListener('scroll',checkNearBottom)
      document.body.removeEventListener('scroll',checkNearBottom)
    }
  },[visible,cursor,specific,paging,posts.length,feedMode,serverSearch])

  return <main className="mx-auto -mt-5 md:-mt-7 max-w-[660px] space-y-2 pb-10 sm:space-y-2.5">
    <CompactPageHeader title="Hits & Vibes" searchValue={search} onSearchChange={setSearch}
      onSearchSubmit={term=>setServerSearch(String(term||'').trim())}
      searchPlaceholder="Search Vibes…" searchLabel="Search Vibes posts and people"
      fixed innerClassName="mx-auto max-w-[660px]"/>
    {!specific&&<nav className="ct-filter-tabs gap-5 border-b-0 px-1" aria-label="Vibes feed filters">
      {[['for_you','For You'],['keeping_up','Keeping Up']].map(([mode,label])=>
        <button key={mode} type="button" className="ct-filter-tab min-h-10"
          aria-pressed={feedMode===mode} onClick={()=>chooseFeed(mode)}>{label}</button>)}
    </nav>}
    <ContextualMatchesRail surface="vibes" />
    <form onSubmit={publish} aria-label="Create a Vibe" className="-mx-4 sm:mx-0 rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-black/10 bg-white px-4 py-3.5 sm:p-4 shadow-none sm:shadow-sm">
      <div className="flex gap-3">
        <Avatar user={user}/>
        <div className="min-w-0 flex-1">
          <label htmlFor="vibe-text" className="sr-only">Say something…</label>
          <div className="relative">
            <textarea id="vibe-text" value={text} onChange={e=>setText(e.target.value)}
              rows={2} placeholder="Say something…" aria-invalid={textLimitExceeded}
              aria-describedby={textLimitExceeded?'vibe-text-limit-error':undefined}
              className="block w-full min-h-0 resize-y rounded-xl border-0 bg-[#F7F3EB] px-3 py-2 text-[13px] placeholder:text-transparent outline-none focus:ring-2 focus:ring-[#0A13E6]"/>
            {!text && (
              <span aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-3 right-3 flex items-center text-[13px] text-gray-500">
                Say something…
              </span>
            )}
          </div>
          {textLimitExceeded&&<p id="vibe-text-limit-error" role="alert" className="mt-1 text-[12px] font-medium text-red-700">
            This Vibe exceeds the 10,000-character limit. Shorten it before posting.
          </p>}
        </div>
      </div>
      {photos.length>0&&<div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {photos.map(item=><div key={item.id} className="relative">
          {item.file.type.startsWith('video/')?<video src={item.preview} muted playsInline controls preload="metadata" className="aspect-square w-full rounded-xl bg-black object-contain"/>:<img src={item.preview} alt="Photo ready to post" className="aspect-square w-full rounded-xl object-cover" />}
          <button type="button" title="Remove photo" aria-label="Remove photo"
            disabled={publishing} onClick={()=>{
              URL.revokeObjectURL(item.preview)
              setPhotos(current=>current.filter(photo=>photo.id!==item.id))
              setPostError('')
            }} className="absolute top-1 right-1 grid h-8 w-8 place-items-center rounded-full bg-black/80 text-white">
            <X size={16}/></button>
        </div>)}
      </div>}
      {photos.length>0&&<p className="mt-2 text-[10px] leading-relaxed text-black/45">Without Google Vision, verified uploads publish automatically unless Cloudinary flags them. Once Vision is configured, uncertain media goes to review.</p>}
      {postError&&<p role="alert" className="mt-2 text-[12px] text-red-700">{postError}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-3">
        <div>
          <input ref={fileRef} type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
            aria-label="Choose Vibes photos" className="hidden" onChange={choosePhotos}/>
          <button type="button" disabled={publishing}
            onClick={()=>fileRef.current?.click()}
            className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-[12px] font-bold text-[#0A13E6] hover:bg-blue-50 disabled:opacity-40">
            <ImagePlus size={19}/> Photo / video
          </button>
        </div>
        <button type="submit" disabled={publishing||(!text.trim()&&!photos.length)}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#0A13E6] px-6 text-[12px] font-black text-white disabled:opacity-40">
          <Send size={16}/>{publishing?'Posting…':'Post Vibe'}
        </button>
      </div>
    </form>
    {!specific && <PremiumDiscoveryStrip surface="vibes" search={serverSearch} />}
    {specific&&<Link to="/vibes" className="block text-[12px] font-bold text-[#0A13E6]">← Back to all Vibes</Link>}
    {(loading||(!specific&&!feedReady))&&<p role="status" className="py-10 text-center text-[13px] text-black/50">Loading the community feed…</p>}
    {error&&<div role="alert" className="bg-red-50 p-4 text-[12px] text-red-700">
      {error}<button type="button" onClick={()=>setFeedTick(current=>current+1)}
        className="ml-3 inline-flex items-center gap-1 underline"><RefreshCw size={14}/> Retry</button>
    </div>}
    {visible&&!posts.length&&<div className="-mx-4 sm:mx-0 bg-white p-10 text-center sm:rounded-2xl sm:border sm:border-black/10">
      <MessageCircle size={26} className="mx-auto text-black/30"/>
      <p className="mt-3 text-[14px] font-black">{feedMode==='keeping_up'?'No updates from people you KeepUp with yet':'Nothing here yet'}</p>
      <p className="mt-1 text-[12px] text-black/50">{feedMode==='keeping_up'
        ? 'KeepUp with Talent from their profiles to see their public Vibes here.'
        : 'Start the conversation with your first Vibe.'}</p>
      {feedMode==='keeping_up'&&<button type="button" onClick={()=>chooseFeed('for_you')}
        className="mt-3 min-h-11 px-3 text-[12px] font-bold text-[#0A13E6]">Explore For You</button>}
    </div>}
    {visible&&posts.length>0&&<div className="space-y-1.5 sm:space-y-2.5" aria-label="Vibes posts feed">
      {posts.map(post=><div key={post.id} id={'vibe-feed-'+post.id}>
        <VibeCard post={post} me={user} onOpenComments={openFeedComments}
          onChange={change} onDeleted={id=>updateCachedPosts(items=>items.filter(p=>p.id!==id))}/>
      </div>)}
    </div>}
    {visible&&cursor&&!specific&&<div ref={loadMoreRef} className="py-3 text-center">
      {paging?<p role="status" className="text-[12px] font-semibold text-black/50">Loading more Vibes…</p>
        :pagingError?<p role="alert" className="text-[12px] text-red-700">{pagingError} <button type="button" onClick={older} className="font-bold underline">Retry</button></p>
        :<span className="sr-only">Scroll for more Vibes</span>}
    </div>}
  </main>
}
