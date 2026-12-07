// Path: src/pages/Live/LiveHub.jsx
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Camera, Clapperboard, Clock, Mic, Radio, ShieldAlert, Trophy, Users, Wifi, X } from 'lucide-react'
import { api } from '../../lib/api'
import CompactPageHeader from '../../components/CompactPageHeader.jsx'
import { useAuth } from '../../context/AuthContext'
import UserIdentity from '../../components/UserIdentity'
import { getLiveMedia, startWhipBroadcast } from '../../lib/liveBroadcast'
import { clearLivePublisher, setLivePublisher } from '../../lib/liveSession'
import {platformRecordingType,startPlatformBroadcast} from '../../lib/platformLiveBroadcast.js'

const LIVE_READINESS_HELP = {
  unconfigured: 'The production media relay has not been connected. Configure LIVE_MEDIA_SERVER_URL, LIVE_WHIP_URL and LIVE_HLS_BASE_URL.',
  incomplete: 'The production Live relay requires all three media URLs. Check your deployment environment.',
  invalid: 'The media URL configuration is invalid or uses insecure HTTP. WHIP and HLS must be HTTPS in production.',
  health_http_error: 'The media health endpoint returned an error. Check the exact health-check path and relay availability.',
  unexpected_health_response: 'The media health URL returned an HTML page instead of a media service health response.',
  unreachable: 'Vercel cannot reach the media relay. Check its deployment, hostname, TLS and firewall.',
  preflight_failed: 'The app could not verify Live readiness. Check your connection, session and deployment status.',
  cloudinary_unconfigured:'Configure Cloudinary API keys and enable Live Streaming.',
  cloudinary_unavailable:'Cloudinary Live Streaming is unavailable. Check your account permissions and subscription.',
  livekit_unconfigured:'Configure LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET and LIVE_VIDEO_PROVIDER=livekit in Vercel.',
  livekit_unavailable:'LiveKit Cloud cannot be reached or the credentials are not valid. Check your LiveKit project settings.',
}
const CATEGORIES = ['Music', 'Dance', 'Comedy', 'Fashion', 'Acting', 'Modeling', 'Art & Design', 'Writing', 'Photography', 'Content Creation', 'Sports', 'Other']

function connectionLabel(state) {
  if (state === 'connected') return 'Connected'
  if (state === 'connecting' || state === 'new') return 'Connecting…'
  if (state === 'disconnected') return 'Reconnecting…'
  if (state === 'failed') return 'Connection failed'
  return 'Preview'
}

function formatReplayRemaining(expiresAt) {
  if (!expiresAt) return '7-day replay'
  const diffMs = Date.parse(expiresAt) - Date.now()
  if (Number.isNaN(diffMs) || diffMs <= 0) return 'Replay expiring'
  const hours = Math.floor(diffMs / 3600_000)
  const days = Math.floor(hours / 24)
  if (days >= 1) return `${days}d ${hours % 24}h left`
  return `${Math.max(1, hours)}h left`
}

const DISCOVERY_TABS = [
  { id: 'live_now', label: 'LIVE NOW' },
  { id: 'all', label: 'All active' },
  { id: 'replays', label: '7-Day Replays' },
  { id: 'bento_clips', label: '60s Bento Clips' },
]

export default function LiveHub() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const previewRef = useRef(null)
  const handedOffRef = useRef(false)
  const [rooms, setRooms] = useState([])
  const [bentoClips, setBentoClips] = useState([])
  const [liveNowCount, setLiveNowCount] = useState(0)
  const [discoveryTab, setDiscoveryTab] = useState('live_now')
  const [discoveryCategory, setDiscoveryCategory] = useState('All')
  const [search, setSearch] = useState('')
  const [roomsLoading, setRoomsLoading] = useState(true)
  const [roomsError, setRoomsError] = useState('')
  const [mediaReadiness,setMediaReadiness]=useState(null)
  const [roomsRetry, setRoomsRetry] = useState(0)
  const [creating, setCreating] = useState(false)
  const [starting, setStarting] = useState(false)
  const [connectionStatus, setConnectionStatus] = useState('idle')
  const [media, setMedia] = useState(null)
  const [devices, setDevices] = useState({ cameras: [], microphones: [] })
  const [form, setForm] = useState({ title: '', category: CATEGORIES[0], camera: '', microphone: '' })
  const [error, setError] = useState('')
  const [moderation, setModeration] = useState(null)
  const [appealTargetId, setAppealTargetId] = useState('')
  const [appealText, setAppealText] = useState('')
  const [appealBusy, setAppealBusy] = useState(false)
  const [appealNotice, setAppealNotice] = useState('')

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        if (discoveryTab === 'bento_clips') {
          const [clipsRes, roomsRes] = await Promise.all([
            api.getLiveBentoClips(),
            api.getLiveRooms({ filter: 'live_now' }),
          ])
          if (!cancelled) {
            setBentoClips(clipsRes.clips || [])
            setLiveNowCount(Number(roomsRes.live_now_count ?? (roomsRes.rooms || []).length))
            setRoomsError('')
          }
        } else {
          const data = await api.getLiveRooms({
            filter: discoveryTab,
            category: discoveryCategory !== 'All' ? discoveryCategory : undefined,
            q: search.trim() || undefined,
          })
          if (!cancelled) {
            setRooms(data.rooms || [])
            setLiveNowCount(Number(data.live_now_count || 0))
            setRoomsError('')
          }
        }
      } catch (err) {
        if (!cancelled) setRoomsError(err?.message || 'Could not load Live rooms.')
      } finally {
        if (!cancelled) setRoomsLoading(false)
      }
    }
    setRoomsLoading(true)
    load()
    const timer = setInterval(load, 12000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [roomsRetry, discoveryTab, discoveryCategory, search])

  useEffect(()=>{
    let active=true
    const check=()=>api.getLiveMediaStatus().then(value=>{if(active)setMediaReadiness(value)})
      .catch(()=>{if(active)setMediaReadiness({broadcast_ready:false,reason:'preflight_failed'})})
    check()
    api.getMyLiveModeration().then(value=>{if(active)setModeration(value)}).catch(()=>{})
    return()=>{active=false}
  },[])

  useEffect(() => () => {
    if (!handedOffRef.current) media?.getTracks().forEach((track) => track.stop())
  }, [media])

  useEffect(() => {
    if (previewRef.current && media) previewRef.current.srcObject = media
  }, [media, creating])

  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return
    try {
      const list = await navigator.mediaDevices.enumerateDevices()
      setDevices({
        cameras: list.filter((device) => device.kind === 'videoinput'),
        microphones: list.filter((device) => device.kind === 'audioinput'),
      })
    } catch {}
  }

  async function openPreview() {
    // Verify at the moment the user starts. A cached false result from page
    // load must not lock out a server that was brought online afterward.
    let readiness
    try{
      readiness=await api.getLiveMediaStatus()
      setMediaReadiness(readiness)
    }catch{
      readiness={broadcast_ready:false,reason:'preflight_failed'}
      setMediaReadiness(readiness)
    }
    if(readiness.broadcast_ready&&readiness.mode==='cloudinary'){
      setError('')
      setConnectionStatus('ready')
      handedOffRef.current=false
      setMedia(null)
      setCreating(true)
      return
    }
    if(!readiness.broadcast_ready){
      setError(readiness.message||LIVE_READINESS_HELP[readiness.reason] || 'Browser broadcasting is unavailable until the media relay is ready.')
      return
    }
    setError('')
    setConnectionStatus('preview')
    handedOffRef.current = false
    try {
      if(readiness.mode==='platform')platformRecordingType()
      const stream = await getLiveMedia()
      setMedia(stream)
      setCreating(true)
      await refreshDevices()
    } catch (err) {
      setConnectionStatus('failed')
      setError(err?.message || 'Could not access the camera or microphone.')
    }
  }

  async function switchDevices(next) {
    setForm(next)
    if (!creating) return
    setError('')
    try {
      const stream = await getLiveMedia({ videoDeviceId: next.camera, audioDeviceId: next.microphone })
      media?.getTracks().forEach((track) => track.stop())
      setMedia(stream)
    } catch (err) {
      setError(err?.message || 'Could not switch camera or microphone.')
    }
  }

  function closePreview() {
    media?.getTracks().forEach((track) => track.stop())
    setMedia(null)
    setCreating(false)
    setStarting(false)
    setConnectionStatus('idle')
    setError('')
  }

  async function goLive(event) {
    event.preventDefault()
    if ((!media && mediaReadiness?.mode!=='cloudinary') || starting) return
    setError('')
    setStarting(true)
    let streamId = null
    let createdMode = null
    let publisher = null
    try {
      setConnectionStatus('connecting')
      const created = await api.liveAction({ action: 'create_stream', title: form.title, category: form.category })
      streamId = created.stream.id
      createdMode = created.media_mode
      if(created.media_mode==='cloudinary'){
        handedOffRef.current=true
        navigate(`/live/stage/${streamId}`,{state:{isHost:true,mediaMode:'cloudinary'}})
      }else if(created.media_mode==='platform'){
        publisher=await startPlatformBroadcast({streamId,mediaStream:media,onConnectionState:setConnectionStatus})
        setLivePublisher(streamId,publisher)
        handedOffRef.current=true
        navigate(`/live/stage/${streamId}`,{state:{isHost:true,mediaMode:'platform'}})
      }else if(created.media_mode==='livekit'){
        const {startLivekitBroadcast}=await import('../../lib/livekitBroadcast.js')
        publisher=await startLivekitBroadcast({
          url:created.url,token:created.token,mediaStream:media,onConnectionState:setConnectionStatus,
        })
        setLivePublisher(streamId,publisher)
        // Provider track registration can lag a successful client publish briefly.
        for(let attempt=0;attempt<4;attempt++){
          try{await api.liveAction({action:'mark_live',stream_id:streamId});break}
          catch(err){if(err.status!==409||attempt===3)throw err
            await new Promise(resolve=>setTimeout(resolve,700))}
        }
        handedOffRef.current=true
        sessionStorage.setItem(`chombutar-live-publisher:${streamId}`,'livekit')
        navigate(`/live/stage/${streamId}`,{state:{isHost:true,mediaMode:'livekit'}})
      }else{
        publisher=await startWhipBroadcast({
          ingestUrl:created.ingest_url,publishToken:created.publish_token,
          mediaStream:media,onConnectionState:setConnectionStatus,
        })
        setLivePublisher(streamId,publisher)
        await api.liveAction({action:'mark_live',stream_id:streamId})
        handedOffRef.current=true
        sessionStorage.setItem(`chombutar-live-publisher:${streamId}`,'mediamtx')
        navigate(`/live/stage/${streamId}`,{state:{isHost:true,mediaMode:'mediamtx'}})
      }
    } catch (err) {
      if (streamId) {
        if(['cloudinary','livekit','platform'].includes(createdMode))
          await api.liveAction({action:'end_stream',stream_id:streamId}).catch(()=>{})
        else await api.liveAction({action:'publisher_state',stream_id:streamId,state:'failed'}).catch(()=>{})
        await clearLivePublisher(streamId).catch(() => {})
      } else if (publisher) {
        await publisher.stop().catch(() => {})
      }
      setConnectionStatus('failed')
      setError(err?.message || 'Could not start Live.')
    } finally {
      setStarting(false)
    }
  }

  const canGoLive = ['talent', 'dual'].includes(user?.role)
  const liveRestrictedUntil = moderation?.live_restricted_until || null
  const isLiveRestricted = Boolean(liveRestrictedUntil && new Date(liveRestrictedUntil).getTime() > Date.now())
  const searchTerm = search.trim().toLowerCase()
  const visibleRooms = rooms.filter((room) => [room.title, room.category, room.username, room.full_name, room.host_username]
    .some((value) => String(value ?? '').toLowerCase().includes(searchTerm)))
  const visibleClips = bentoClips.filter((clip) => {
    const catMatch = discoveryCategory === 'All' || !clip.hat_title || String(clip.title || '').toLowerCase().includes(discoveryCategory.toLowerCase())
    if (!searchTerm) return catMatch
    return [clip.title, clip.source_stream_title, clip.hat_title, clip.username, clip.full_name]
      .some((value) => String(value ?? '').toLowerCase().includes(searchTerm))
  })

  async function submitModerationAppeal(event) {
    event.preventDefault()
    if (!appealTargetId || appealBusy) return
    setAppealBusy(true)
    setError('')
    setAppealNotice('')
    try {
      await api.liveAction({ action: 'appeal_moderation', moderation_action_id: appealTargetId, explanation: appealText })
      setAppealTargetId('')
      setAppealText('')
      setAppealNotice('Appeal submitted. An admin will review it within 48 hours.')
      setModeration(await api.getMyLiveModeration())
    } catch (err) {
      setError(err?.message || 'Could not submit moderation appeal.')
    } finally {
      setAppealBusy(false)
    }
  }

  return (
    <div className="max-w-[860px] mx-auto space-y-5 pb-8">
      <CompactPageHeader title="ChombuTar Live" icon={Radio} searchValue={search} onSearchChange={setSearch}
        searchPlaceholder="Search live rooms…" searchLabel="Search live rooms by title, category or host"/>

      {mediaReadiness?.broadcast_ready&&mediaReadiness.mode==='platform'&&<p role="status" className="p-3 text-[12px] text-blue-900">
        Preview your camera, add a title and start Live. Viewers receive video and sound with a short delay. Keep this tab open while broadcasting.
      </p>}

      {mediaReadiness?.broadcast_ready&&mediaReadiness.mode==='livekit'&&<p role="status" className="rounded-xl bg-blue-50 p-3 text-[12px] text-blue-900">
        LiveKit Cloud is ready. Allow camera and microphone, preview your video, then select Start Live. No OBS, RTMP key or VPS needed.
      </p>}
      {mediaReadiness?.broadcast_ready&&mediaReadiness.mode==='mediamtx'&&<p role="status" className="rounded-xl bg-blue-50 p-3 text-[12px] text-blue-900">
        Go Live directly with your phone or computer camera. Allow camera and microphone, review the preview, and start streaming. No OBS or stream key required.
      </p>}
      {mediaReadiness?.broadcast_ready&&mediaReadiness.mode==='cloudinary'&&<p role="status" className="rounded-xl bg-blue-50 p-3 text-[12px] text-blue-900">
        Live uses Cloudinary RTMP. Create a room, then start broadcasting from OBS or an RTMP-capable phone app. Your broadcast is marked LIVE only after Cloudinary detects actual video.
      </p>}
      {mediaReadiness?.broadcast_ready===false&&<div role="alert" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12px] text-amber-900">
        <p className="font-bold">Live Broadcast connection unavailable ({mediaReadiness.reason||'transport not ready'}).</p>
        <p>{LIVE_READINESS_HELP[mediaReadiness.reason] || 'Video publishing requires a running WHIP/MediaMTX relay and HLS playback endpoint.'}</p>
        <p className="text-[11px]">A camera preview alone is not a public broadcast. ChombuTar needs a working LiveKit Cloud or MediaMTX connection.</p>
        <button type="button" onClick={async()=>{
          try{setMediaReadiness(await api.getLiveMediaStatus())}
          catch{setMediaReadiness({broadcast_ready:false,reason:'preflight_failed'})}
        }} className="min-h-10 rounded-full border border-amber-400 px-4 font-bold">
          Recheck streaming server
        </button>
      </div>}

      {(moderation?.actions?.length > 0 || appealNotice) && (
        <section aria-label="Live moderation status" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-2.5 text-[12px]">
          <div className="flex items-center gap-2 font-black text-amber-950">
            <ShieldAlert size={16} />
            <span>
              {isLiveRestricted
                ? `7-day Live restriction active until ${new Date(liveRestrictedUntil).toLocaleString()}`
                : moderation?.inquire_restricted_until
                  ? `24-hour Inquire restriction active until ${new Date(moderation.inquire_restricted_until).toLocaleString()}`
                  : `Live moderation notices (${moderation?.active_strikes || 0} active)`}
            </span>
          </div>
          {appealNotice && <p role="status" className="font-semibold text-emerald-800">{appealNotice}</p>}
          <div className="space-y-2">
            {(moderation?.actions || []).slice(0, 3).map((item) => (
              <div key={item.id} className="rounded-xl border border-amber-200 bg-white p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-black">
                    Strike {item.strike_level}: {item.action_type === 'live_7d' ? '7-day Live restriction' : item.action_type === 'inquire_24h' ? '24-hour Inquire restriction' : 'Warning'}
                  </span>
                  <span className="text-[10.5px] font-bold uppercase text-black/50">{item.status}</span>
                </div>
                {item.reason && <p className="text-[11.5px] text-black/70">{item.reason}</p>}
                {item.appeal_status ? (
                  <p className="text-[11px] font-semibold text-[#0A13E6]">
                    Appeal {item.appeal_status}
                    {item.appeal_status === 'pending' && item.appeal_due_at ? ` · Review SLA due ${new Date(item.appeal_due_at).toLocaleString()}` : ''}
                    {item.appeal_resolution_note ? ` · ${item.appeal_resolution_note}` : ''}
                  </p>
                ) : item.status !== 'overturned' && (
                  <button
                    type="button"
                    onClick={() => { setAppealTargetId(item.id); setAppealText('') }}
                    className="text-[11px] font-bold text-[#0A13E6] underline"
                  >
                    Appeal decision (48h review)
                  </button>
                )}
              </div>
            ))}
          </div>
          {appealTargetId && (
            <form onSubmit={submitModerationAppeal} className="space-y-2 rounded-xl border border-black/15 bg-white p-3">
              <label className="block text-[11px] font-bold text-black">
                Appeal explanation (15–1,000 characters)
                <textarea
                  rows={2}
                  minLength={15}
                  maxLength={1000}
                  required
                  value={appealText}
                  onChange={(e) => setAppealText(e.target.value)}
                  placeholder="Explain why this warning or restriction should be overturned…"
                  className="mt-1 w-full rounded-xl border border-black/20 p-2.5 text-[12px] outline-none focus:border-black"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={appealBusy || appealText.trim().length < 15} className="h-9 rounded-full bg-black px-4 text-[11px] font-bold text-white disabled:opacity-40">
                  {appealBusy ? 'Submitting…' : 'Submit appeal'}
                </button>
                <button type="button" onClick={() => setAppealTargetId('')} className="h-9 rounded-full border border-black/20 px-4 text-[11px] font-bold">
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      <nav aria-label="Live modes" className="flex flex-wrap items-center gap-2 rounded-2xl border border-black/10 bg-white p-2">
        <button type="button" disabled={canGoLive && isLiveRestricted} onClick={() => {
          if (creating) closePreview()
          else if (canGoLive) openPreview()
          else document.getElementById('live-now-list')?.scrollIntoView({behavior:'smooth',block:'start'})
        }}
          aria-current="page" aria-pressed
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white disabled:opacity-45">
          <Radio size={14}/> {isLiveRestricted ? 'Live restricted (7 days)' : creating ? 'Close broadcast setup' : mediaReadiness?.mode==='cloudinary' ? 'RTMP broadcast setup' : 'Go Live from camera'}
        </button>
        <Link to="/live/competitions" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-black/15 px-4 text-[12px] font-bold hover:bg-blue-50">
          <Trophy size={14}/> Stage competitions
        </Link>
      </nav>

      {error && <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] font-semibold text-red-700">{error}</div>}

      {creating && (
        <form onSubmit={goLive} className="bg-white border-[1.5px] border-black rounded-[24px] overflow-hidden">
          <div className="relative aspect-video bg-black">
            {mediaReadiness?.mode==='cloudinary'
              ? <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-white">
                  <Radio size={38}/><p className="text-sm font-bold">Cloudinary RTMP broadcasting</p>
                  <p className="max-w-md text-xs text-white/75">Create the Live room here. Copy your private RTMP server and key into OBS or an RTMP-capable mobile broadcaster to transmit video to viewers.</p>
                </div>
              : <video ref={previewRef} autoPlay muted playsInline className="w-full h-full object-cover"/>}
            <div className="absolute top-3 left-3 rounded-full bg-black/65 text-white px-3 py-1.5 text-[10px] font-bold">{connectionLabel(connectionStatus)}</div>
            <button type="button" disabled={starting} onClick={closePreview} className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/65 text-white grid place-items-center disabled:opacity-50"><X size={16} /></button>
          </div>
          <div className="p-4 grid sm:grid-cols-2 gap-3">
            <input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Live title" maxLength={120} required className="h-11 rounded-xl border border-black/20 px-3 text-[13px] outline-none focus:border-black" />
            <select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} className="h-11 rounded-xl border border-black/20 px-3 text-[13px] bg-white">{CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select>
            {mediaReadiness?.mode!=='cloudinary'&&<><label className="text-[11px] font-bold text-black/55"><span className="flex items-center gap-1 mb-1"><Camera size={12} /> Camera</span><select disabled={starting} value={form.camera} onChange={(event) => switchDevices({ ...form, camera: event.target.value })} className="w-full h-10 rounded-xl border border-black/20 px-2 bg-white text-[12px] disabled:opacity-50"><option value="">Default camera</option>{devices.cameras.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label || 'Camera'}</option>)}</select></label>
            <label className="text-[11px] font-bold text-black/55"><span className="flex items-center gap-1 mb-1"><Mic size={12} /> Microphone</span><select disabled={starting} value={form.microphone} onChange={(event) => switchDevices({ ...form, microphone: event.target.value })} className="w-full h-10 rounded-xl border border-black/20 px-2 bg-white text-[12px] disabled:opacity-50"><option value="">Default microphone</option>{devices.microphones.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label || 'Microphone'}</option>)}</select></label>
            </>}
            <button disabled={starting} className="sm:col-span-2 h-11 rounded-full bg-[#0A13E6] text-white text-[13px] font-bold flex items-center justify-center gap-2 disabled:opacity-60"><Wifi size={14} /> {starting?'Connecting Live camera…':mediaReadiness?.mode==='cloudinary'?'Create RTMP Live room':'Start Live'}</button>
          </div>
        </form>
      )}

      <section id="live-now-list" className="scroll-mt-36 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label="Live discovery filters">
            {DISCOVERY_TABS.map((tab) => {
              const active = discoveryTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setDiscoveryTab(tab.id)}
                  className={`min-h-10 px-3.5 rounded-full text-[12px] font-bold whitespace-nowrap shrink-0 border transition ${
                    active
                      ? tab.id === 'live_now'
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-black text-white border-black'
                      : 'bg-white text-black/75 border-black/15 hover:border-black'
                  }`}
                >
                  {tab.label}
                  {tab.id === 'live_now' && <span className="ml-1.5 tabular-nums opacity-90">{liveNowCount}</span>}
                </button>
              )
            })}
          </div>
          {discoveryTab !== 'bento_clips' && (
            <label className="text-[11px] font-bold text-black/60 shrink-0">
              <span className="sr-only">Filter by category</span>
              <select
                value={discoveryCategory}
                onChange={(e) => setDiscoveryCategory(e.target.value)}
                className="h-10 rounded-full border border-black/15 bg-white px-3.5 text-[12px] font-semibold text-black outline-none focus:border-black"
              >
                <option value="All">All categories</option>
                {CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
              </select>
            </label>
          )}
        </div>

        {roomsError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
          <span>Live discovery couldn't be refreshed. {roomsError}</span>
          <button type="button" onClick={() => setRoomsRetry((value) => value + 1)}
            className="min-h-10 rounded-full border border-red-300 bg-white px-4 font-bold">Retry loading Live</button>
        </div>}

        {roomsLoading && !rooms.length && !bentoClips.length && <p role="status" className="rounded-2xl bg-white p-6 text-center text-[12px] text-black/55">Loading Live discovery…</p>}

        {discoveryTab === 'bento_clips' ? (
          <>
            {!roomsLoading && !roomsError && !visibleClips.length && (
              <div className="rounded-[22px] border border-black/10 bg-white p-8 text-center text-[12px] text-black/50 font-medium">
                {searchTerm ? 'No matching 60s Bento clips.' : 'No permanent 60-second Bento clips saved yet.'}
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-3">
              {visibleClips.map((clip) => (
                <article key={clip.id} className="bg-white rounded-[22px] border-[1.5px] border-black overflow-hidden flex flex-col">
                  <div className="aspect-video bg-black relative">
                    <video
                      src={clip.clip_url}
                      controls
                      playsInline
                      preload="metadata"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain bg-black"
                    />
                  </div>
                  <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <UserIdentity user={clip} />
                        <span className="shrink-0 text-[11px] font-bold text-black/55 tabular-nums flex items-center gap-1">
                          <Clapperboard size={12} /> {clip.duration_seconds}s
                        </span>
                      </div>
                      <h3 className="text-[14px] font-bold line-clamp-2 text-black">{clip.title}</h3>
                      <p className="text-[11px] font-medium text-black/55 truncate">
                        Permanent Bento clip
                        {clip.hat_title ? ` · Hat: ${clip.hat_title}` : ''}
                        {clip.source_stream_title ? ` · From ${clip.source_stream_title}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {clip.stream_id && (
                        <Link to={`/live/stage/${clip.stream_id}`} className="inline-flex min-h-9 items-center rounded-full border border-black/15 px-3 text-[11px] font-bold text-black hover:border-black">
                          View session
                        </Link>
                      )}
                      {clip.hat_id && (
                        <Link to={`/hats/${clip.hat_id}`} className="inline-flex min-h-9 items-center rounded-full bg-black px-3 text-[11px] font-bold text-white">
                          Open Hat
                        </Link>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : (
          <>
            {!roomsLoading && !roomsError && !visibleRooms.length && (
              <div className="rounded-[22px] border border-black/10 bg-white p-8 text-center text-[12px] text-black/50 font-medium">
                {searchTerm
                  ? 'No matching Live streams.'
                  : discoveryTab === 'replays'
                    ? 'No active 7-day replays available right now.'
                    : discoveryTab === 'live_now'
                      ? 'No Talent is broadcasting LIVE NOW.'
                      : 'No active Live sessions right now.'}
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-3">
              {visibleRooms.map((room) => (
                <Link key={room.id} to={`/live/stage/${room.id}`} className="bg-white rounded-[22px] border-[1.5px] border-black p-4 hover:-translate-y-0.5 transition">
                  <div className="flex items-center justify-between gap-3">
                    <UserIdentity user={room} />
                    <span className={`shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${
                      room.status === 'live'
                        ? 'bg-red-600 text-white'
                        : room.status === 'ended'
                          ? 'bg-[#F7F3EB] text-black border border-black/15'
                          : 'bg-black/75 text-white'
                    }`}>
                      {room.status === 'live' ? 'LIVE NOW' : room.status === 'ended' ? 'REPLAY' : room.status.toUpperCase()}
                    </span>
                  </div>
                  <h3 className="mt-4 text-[15px] font-bold line-clamp-2">{room.title}</h3>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-black/55 font-semibold">
                    <span className="truncate">
                      {room.category}
                      {room.status === 'ended' && room.replay_expires_at ? ` · ${formatReplayRemaining(room.replay_expires_at)}` : ''}
                      {room.bento_clip_count > 0 ? ` · ${room.bento_clip_count} Bento clip${room.bento_clip_count === 1 ? '' : 's'}` : ''}
                    </span>
                    <span className="flex items-center gap-1 tabular-nums shrink-0">
                      {room.status === 'ended' ? <><Clock size={12} /> 7d window</> : <><Users size={12} /> {room.viewer_count || 0}</>}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
