// Path: src/pages/Live/StageRoom.jsx
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Hls from 'hls.js'
import {
  ArrowLeft,
  Briefcase,
  Camera,
  Check,
  Gift as GiftIcon,
  Heart,
  Lock,
  Maximize,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Share2,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  VideoOff,
  Wifi,
} from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import UserIdentity from '../../components/UserIdentity'
import CompactPageHeader from '../../components/CompactPageHeader.jsx'
import { connectLiveRealtime } from '../../lib/liveRealtime'
import { clearLivePublisher, getLivePublisher } from '../../lib/liveSession'
import { NegotiationProposalModal, formatPrice } from '../../components/bentoCardShared'
import { bookHat } from '../../lib/hatActions'
import { PRIVATE_LIVE_EMOJIS, QUICK_TIP_AMOUNTS } from '../../../shared/liveSessionContext.js'
import PlatformLivePlayer from './PlatformLivePlayer.jsx'
const LiveKitStage = lazy(() => import('./LiveKitStage.jsx'))

function money(n) { return `₦${Number(n || 0).toLocaleString()}` }
function makeKey() { return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}` }

function applyQuality(hls, mode) {
  const levels = hls?.levels || []
  if (!levels.length) return

  if (mode === 'auto') {
    hls.autoLevelCapping = -1
    hls.currentLevel = -1
    return
  }

  const ranked = levels
    .map((level, index) => ({ index, height: Number(level.height || 0), bitrate: Number(level.bitrate || 0) }))
    .sort((a, b) => (a.height || a.bitrate) - (b.height || b.bitrate))

  if (mode === 'data_saver') {
    const capped = ranked.filter((level) => level.height ? level.height <= 360 : level.bitrate <= 650000)
    const target = (capped.length ? capped[capped.length - 1] : ranked[0])?.index ?? 0
    hls.currentLevel = -1
    hls.autoLevelCapping = target
    return
  }

  const highest = ranked[ranked.length - 1]?.index ?? -1
  hls.autoLevelCapping = highest
  hls.currentLevel = highest
}

function StreamPlayer({ src, quality, onState }) {
  const videoRef = useRef(null)
  const hlsRef = useRef(null)
  const retryTimerRef = useRef(null)
  const retriesRef = useRef(0)

  useEffect(() => {
    if (hlsRef.current) applyQuality(hlsRef.current, quality)
  }, [quality])

  useEffect(() => {
    const video = videoRef.current
    clearTimeout(retryTimerRef.current)
    retriesRef.current = 0
    if (!video || !src) {
      onState?.('unavailable')
      return undefined
    }

    const onPlaying = () => onState?.('playing')
    const onWaiting = () => onState?.('loading')
    const onEnded = () => onState?.('ended')
    const onNativeError = () => onState?.('error')
    video.addEventListener('playing', onPlaying)
    video.addEventListener('waiting', onWaiting)
    video.addEventListener('ended', onEnded)
    video.addEventListener('error', onNativeError)

    let hls = null
    if (Hls.isSupported()) {
      onState?.('loading')
      hls = new Hls({
        lowLatencyMode: true,
        enableWorker: true,
        backBufferLength: 30,
        liveSyncDurationCount: 2,
        liveMaxLatencyDurationCount: 6,
        maxLiveSyncPlaybackRate: 1.15,
      })
      hlsRef.current = hls
      hls.attachMedia(video)
      hls.on(Hls.Events.MEDIA_ATTACHED, () => hls.loadSource(src))
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        applyQuality(hls, quality)
        retriesRef.current = 0
        video.play().catch(() => onState?.('loading'))
      })
      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        retriesRef.current = 0
        if (!video.paused && video.readyState >= 2) onState?.('playing')
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data?.fatal) return
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (retriesRef.current >= 6) {
            onState?.('error')
            return
          }
          retriesRef.current += 1
          onState?.('reconnecting')
          clearTimeout(retryTimerRef.current)
          retryTimerRef.current = setTimeout(() => hls.startLoad(), Math.min(8000, 750 * retriesRef.current))
          return
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          onState?.('reconnecting')
          hls.recoverMediaError()
          return
        }
        onState?.('error')
        hls.destroy()
      })
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      onState?.('loading')
      video.src = src
      video.play().catch(() => onState?.('loading'))
    } else {
      onState?.('unsupported')
    }

    return () => {
      clearTimeout(retryTimerRef.current)
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('waiting', onWaiting)
      video.removeEventListener('ended', onEnded)
      video.removeEventListener('error', onNativeError)
      hls?.destroy()
      if (hlsRef.current === hls) hlsRef.current = null
      video.removeAttribute('src')
      video.load()
    }
  }, [src, onState])

  return <video ref={videoRef} controls autoPlay playsInline className="w-full h-full object-contain bg-black" />
}

function FallbackStage({ mediaStream, isHost }) {
  const videoRef = useRef(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video || !mediaStream) return
    video.srcObject = mediaStream
    video.play().catch(() => {})
    return () => {
      if (video.srcObject === mediaStream) video.srcObject = null
    }
  }, [mediaStream])

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#070713] text-white">
      <div className="absolute -left-[12%] -top-[20%] w-[58%] h-[78%] rounded-full bg-[#0A13E6]/45 blur-3xl animate-pulse" />
      <div className="absolute -right-[10%] top-[5%] w-[48%] h-[68%] rounded-full bg-fuchsia-500/30 blur-3xl animate-pulse" />
      <div className="absolute left-[28%] -bottom-[30%] w-[48%] h-[72%] rounded-full bg-cyan-400/20 blur-3xl animate-pulse" />
      <div className="absolute inset-[12%] rounded-full border border-white/15 shadow-[0_0_80px_rgba(255,255,255,0.08)]" />
      <div className="absolute inset-[22%] rounded-full border border-white/10" />
      {mediaStream ? (
        <video ref={videoRef} muted autoPlay playsInline className="absolute inset-0 w-full h-full object-cover opacity-70" />
      ) : (
        <div className="absolute inset-0 grid place-items-center">
          <div className="w-24 h-24 rounded-full border border-white/20 bg-white/[0.04] backdrop-blur-md animate-pulse" />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/30" />
      <div className="absolute inset-x-4 bottom-4 rounded-2xl border border-white/15 bg-black/45 backdrop-blur-md px-4 py-3">
        <p className="text-[11px] font-bold tracking-wide">{isHost ? 'SERVERLESS FALLBACK • PRIVATE CAMERA PREVIEW' : 'SERVERLESS FALLBACK • LIVE ROOM ACTIVE'}</p>
        <p className="mt-1 text-[10px] leading-relaxed text-white/65">
          {isHost
            ? 'Your camera stays on this device. Viewers can interact and support you, but they cannot see this video until the Live media server is connected.'
            : 'The Talent is live for interaction and support. Video transmission is temporarily unavailable until ChombuTar Live moves to its media server.'}
        </p>
      </div>
    </div>
  )
}

function supportIdentity(support) {
  return {
    username: support.supporter_username,
    full_name: support.supporter_full_name,
    avatar_url: support.supporter_avatar_url,
    role: support.supporter_role,
    company_suffix: support.supporter_company_suffix,
  }
}

function senderIdentity(item) {
  return {
    username: item.sender_username,
    full_name: item.sender_full_name,
    avatar_url: item.sender_avatar_url,
    role: item.sender_role,
    company_suffix: item.sender_company_suffix,
  }
}

function formatClockTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function playbackMessage(state) {
  if (state === 'reconnecting') return 'Reconnecting to HLS…'
  if (state === 'unavailable') return 'HLS stream is not available yet.'
  if (state === 'unsupported') return 'This browser cannot play HLS.'
  if (state === 'error') return 'HLS playback failed. The media server may be unavailable.'
  if (state === 'loading') return 'Loading Live chunks…'
  return ''
}

function publisherLabel(state) {
  if (state === 'connected') return 'Broadcast connected'
  if (state === 'disconnected') return 'Broadcast reconnecting…'
  if (state === 'failed') return 'Broadcast connection failed'
  if (state === 'connecting' || state === 'new') return 'Broadcast connecting…'
  return state ? `Broadcast: ${state}` : 'Broadcast session unavailable'
}

function CloudinaryBroadcastSetup({id,status,onRefresh}){
  const [info,setInfo]=useState(null)
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState('')
  const [reveal,setReveal]=useState(false)
  const [copied,setCopied]=useState('')
  async function revealSettings(){
    setLoading(true);setError('')
    try{setInfo(await api.getCloudinaryPublisher(id))}
    catch(err){setError(err.message||'Could not load private broadcast settings.')}
    finally{setLoading(false)}
  }
  async function copy(value,label){
    try{await navigator.clipboard.writeText(value);setCopied(label)}
    catch{setError('Copy unavailable. Select the value and copy it manually.')}
  }
  return <section aria-label="Cloudinary broadcasting settings" className="space-y-3 rounded-2xl border border-[#A6B0FF] bg-white p-4">
    <h2 className="text-[15px] font-black">Broadcast via Cloudinary RTMP</h2>
    <p className="text-[12px] text-black/65">Use OBS Studio on a computer or a mobile RTMP broadcaster. Open its Stream settings, choose Custom RTMP, paste the server and private stream key, then press Start Streaming in that app.</p>
    {status!=='live'&&<p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">Waiting for real video input. Cloudinary may take up to a minute to publish the HLS stream.</p>}
    {error&&<p role="alert" className="text-[12px] font-semibold text-red-700">{error}</p>}
    {!info?<button type="button" onClick={revealSettings} disabled={loading}
      className="min-h-11 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white disabled:opacity-50">
      {loading?'Loading…':'View my RTMP broadcast settings'}
    </button>:<div className="space-y-3">
      <label className="block text-[12px] font-bold">RTMP server
        <input readOnly value={info.rtmp_url} onFocus={e=>e.target.select()} className="mt-1 block w-full min-w-0 rounded-lg border border-black/15 p-3 text-[12px]"/>
      </label>
      <button type="button" onClick={()=>copy(info.rtmp_url,'server')} className="min-h-10 rounded-full border border-black/15 px-4 text-[12px] font-bold">
        {copied==='server'?'Server copied':'Copy server address'}
      </button>
      <label className="block text-[12px] font-bold">Private stream key — do not share
        <input readOnly type={reveal?'text':'password'} value={info.stream_key}
          onFocus={e=>e.target.select()} autoComplete="off" spellCheck={false}
          className="mt-1 block w-full min-w-0 rounded-lg border border-black/15 p-3 text-[12px]"/>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={()=>setReveal(v=>!v)} className="min-h-10 rounded-full border border-black/15 px-4 text-[12px] font-bold">{reveal?'Hide key':'Reveal key'}</button>
        <button type="button" onClick={()=>copy(info.stream_key,'key')} className="min-h-10 rounded-full border border-black/15 px-4 text-[12px] font-bold">{copied==='key'?'Key copied':'Copy stream key'}</button>
      </div>
    </div>}
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={onRefresh} className="min-h-10 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white">Check broadcast status</button>
      <p className="text-[11px] text-black/55">After pressing Start Streaming in OBS, this page updates the status automatically. To end broadcasting, stop OBS and use End Live here.</p>
    </div>
  </section>
}

export default function StageRoom() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { refreshUser } = useAuth()
  const shellRef = useRef(null)
  const lastPublisherStateRef = useRef('')
  const [room, setRoom] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(null)
  const [quality, setQuality] = useState('auto')
  const [playbackState, setPlaybackState] = useState('loading')
  const [publisherConnection, setPublisherConnection] = useState('')
  const [realtimeState, setRealtimeState] = useState('disabled')
  const [supportOpen, setSupportOpen] = useState(false)
  const [selectedGift, setSelectedGift] = useState(null)
  const [customAmount, setCustomAmount] = useState('')
  const [supportError, setSupportError] = useState('')
  const [busy, setBusy] = useState(false)
  const [likeBusy, setLikeBusy] = useState(false)
  const [shareStatus, setShareStatus] = useState('')
  const [keepUpBusy, setKeepUpBusy] = useState(false)
  const [emojiBusy, setEmojiBusy] = useState('')
  const [emojiNotice, setEmojiNotice] = useState('')
  const [inquiryBody, setInquiryBody] = useState('')
  const [quickQuestionId, setQuickQuestionId] = useState(null)
  const [inquiryBusy, setInquiryBusy] = useState(false)
  const [replyDrafts, setReplyDrafts] = useState({})
  const [replyBusyId, setReplyBusyId] = useState('')
  const [hatPickerOpen, setHatPickerOpen] = useState(false)
  const [bookingHat, setBookingHat] = useState(null)
  const [bookingBusy, setBookingBusy] = useState(false)
  const [proposalHat, setProposalHat] = useState(null)
  const [animation, setAnimation] = useState(null)
  const [localMedia, setLocalMedia] = useState({ mic: true, camera: true })

  const load = useCallback(async () => setRoom(await api.getLiveRoom(id)), [id])
  const isHost = Boolean(room?.is_owner)

  const showNotice = useCallback((type, text) => {
    setNotice({ type, text })
  }, [])

  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!shareStatus) return undefined
    const timer = setTimeout(() => setShareStatus(''), 2500)
    return () => clearTimeout(timer)
  }, [shareStatus])

  useEffect(() => {
    if (!emojiNotice) return undefined
    const timer = setTimeout(() => setEmojiNotice(''), 2500)
    return () => clearTimeout(timer)
  }, [emojiNotice])

  useEffect(() => {
    let dead = false
    load().catch((err) => !dead && setError(err.message || 'Failed to load Live.')).finally(() => !dead && setLoading(false))
    const timer = setInterval(() => load().catch(() => {}), 6000)
    return () => { dead = true; clearInterval(timer) }
  }, [load])

  useEffect(() => {
    if (!room || room.is_owner || room.status === 'ended') return
    const beat = () => api.liveAction({ action: 'heartbeat_viewer', stream_id: id }).catch(() => {})
    beat()
    const timer = setInterval(beat, 20000)
    return () => clearInterval(timer)
  }, [id, room?.is_owner, room?.status])

  useEffect(() => {
    const connection = connectLiveRealtime(id, {
      onState: setRealtimeState,
      onEvent: (event) => {
        if (event.type === 'viewer_count') {
          setRoom((current) => current ? { ...current, viewer_count: event.payload?.viewer_count ?? current.viewer_count } : current)
        } else if (event.type === 'likes') {
          setRoom((current) => current ? { ...current, likes: event.payload?.likes ?? current.likes } : current)
        } else if (event.type === 'stream_status') {
          setRoom((current) => current ? {
            ...current,
            status: event.payload?.status || current.status,
            media_status: event.payload?.media_status || current.media_status,
          } : current)
        } else if (event.type === 'support') {
          const payload = event.payload || {}
          const supporter = payload.supporter || {}
          const transaction = payload.transaction || {}
          const gift = payload.gift || {}
          const item = {
            id: transaction.id,
            gift_id: transaction.gift_id || gift.id,
            gross_amount: transaction.gross_amount,
            platform_fee: transaction.platform_fee,
            net_amount: transaction.net_amount,
            created_at: transaction.created_at || event.at,
            gift_name: gift.name,
            icon: gift.icon,
            supporter_id: supporter.id,
            supporter_username: supporter.username,
            supporter_full_name: supporter.full_name,
            supporter_avatar_url: supporter.avatar_url,
            supporter_role: supporter.role,
            supporter_company_suffix: supporter.company_suffix,
          }
          setRoom((current) => current ? {
            ...current,
            recent_support: item.id ? [item, ...(current.recent_support || []).filter((entry) => entry.id !== item.id)].slice(0, 25) : current.recent_support,
          } : current)
          load().catch(() => {})
        }
      },
    })
    return () => connection.close()
  }, [id, load])

  useEffect(() => {
    if (!isHost || room?.media_mode==='cloudinary') return
    const publisher = getLivePublisher(id)
    if (!publisher) {
      if (room?.status !== 'ended') setPublisherConnection('disconnected')
      return
    }
    return publisher.subscribeConnection((state) => {
      setPublisherConnection(state)
      if (['fallback','livekit','platform'].includes(room?.media_mode)) return
      if (!['connected', 'disconnected', 'failed'].includes(state) || lastPublisherStateRef.current === state) return
      lastPublisherStateRef.current = state
      api.liveAction({ action: 'publisher_state', stream_id: id, state }).then(() => load()).catch(() => {})
    })
  }, [id, isHost, load, room?.status, room?.media_mode])

  async function likeLive() {
    if (likeBusy) return
    setLikeBusy(true)
    const previousLiked = Boolean(room?.liked_by_me)
    const previousLikes = Number(room?.likes || 0)
    const optimisticLiked = !previousLiked
    const optimisticLikes = Math.max(0, previousLikes + (optimisticLiked ? 1 : -1))
    setRoom((current) => current ? { ...current, likes: optimisticLikes, liked_by_me: optimisticLiked } : current)
    try {
      const result = await api.liveAction({ action: 'like', stream_id: id })
      setRoom((current) => current ? { ...current, likes: result.likes, liked_by_me: result.liked_by_me } : current)
    } catch (err) {
      setRoom((current) => current ? { ...current, likes: previousLikes, liked_by_me: previousLiked } : current)
      showNotice('error', err.message || 'Could not update like.')
    } finally {
      setLikeBusy(false)
    }
  }

  async function shareLive() {
    const url = `${window.location.origin}/live/stage/${id}`
    const title = room?.title ? `${room.title} — ChombuTar Live` : 'ChombuTar Live'
    let method = 'link'
    if (navigator.share) {
      try {
        await navigator.share({ title, text: room?.category || 'Watch Live on ChombuTar', url })
        method = 'native'
      } catch (err) {
        if (err?.name === 'AbortError') return
      }
    }
    if (method === 'link') {
      try {
        await navigator.clipboard?.writeText(url)
      } catch {
        // Fallback still records share intention cleanly if clipboard permission is blocked.
      }
    }
    setShareStatus(method === 'native' ? 'Shared' : 'Link copied')
    try {
      const result = await api.liveAction({ action: 'share', stream_id: id, method })
      if (isHost && typeof result?.share_count === 'number') {
        setRoom((current) => current ? { ...current, share_count: result.share_count } : current)
      }
    } catch (err) {
      showNotice('error', err.message || 'Could not record share.')
    }
  }

  async function handleKeepUpToggle() {
    if (keepUpBusy || isHost) return
    setKeepUpBusy(true)
    try {
      const result = await api.liveAction({ action: 'toggle_keepup', stream_id: id })
      setRoom((current) => current ? {
        ...current,
        keeping_up: Boolean(result.keeping_up),
        keepup_count: Number(result.keepup_count ?? current.keepup_count ?? 0),
      } : current)
    } catch (err) {
      showNotice('error', err.message || 'Could not update KeepUp.')
    } finally {
      setKeepUpBusy(false)
    }
  }

  async function handlePrivateEmoji(emoji) {
    if (emojiBusy || isHost) return
    setEmojiBusy(emoji)
    try {
      const result = await api.liveAction({ action: 'private_emoji', stream_id: id, emoji })
      setRoom((current) => {
        if (!current) return current
        const existing = Array.isArray(current.private_emojis?.recent_by_me) ? current.private_emojis.recent_by_me : []
        const nextReaction = result?.reaction || { id: makeKey(), emoji, created_at: new Date().toISOString() }
        return {
          ...current,
          private_emojis: {
            ...(current.private_emojis || {}),
            recent_by_me: [nextReaction, ...existing].slice(0, 12),
          },
        }
      })
      setEmojiNotice(`Sent ${emoji} privately to host`)
    } catch (err) {
      showNotice('error', err.message || 'Could not send private emoji.')
    } finally {
      setEmojiBusy('')
    }
  }

  function applyQuickQuestion(question) {
    setInquiryBody(question.message)
    setQuickQuestionId(question.id)
  }

  async function submitPrivateInquiry(event) {
    event.preventDefault()
    const trimmed = inquiryBody.trim()
    if (!trimmed || inquiryBusy || isHost) return
    setInquiryBusy(true)
    try {
      const result = await api.liveAction({
        action: 'private_inquire',
        stream_id: id,
        body: trimmed,
        ...(quickQuestionId ? { quick_question_id: quickQuestionId } : {}),
      })
      if (result?.inquiry) {
        setRoom((current) => current ? {
          ...current,
          private_inquiries: [result.inquiry, ...(current.private_inquiries || [])],
        } : current)
      }
      setInquiryBody('')
      setQuickQuestionId(null)
      showNotice('success', 'Inquiry sent privately to host.')
    } catch (err) {
      showNotice('error', err.message || 'Could not send private inquiry.')
    } finally {
      setInquiryBusy(false)
    }
  }

  async function submitPrivateReply(inquiryId) {
    const draft = String(replyDrafts[inquiryId] || '').trim()
    if (!draft || replyBusyId || !isHost) return
    setReplyBusyId(inquiryId)
    try {
      const result = await api.liveAction({
        action: 'reply_inquiry',
        stream_id: id,
        inquiry_id: inquiryId,
        reply_body: draft,
      })
      if (result?.inquiry) {
        setRoom((current) => current ? {
          ...current,
          private_inquiries: (current.private_inquiries || []).map((item) =>
            item.id === inquiryId ? { ...item, ...result.inquiry } : item,
          ),
        } : current)
      }
      setReplyDrafts((current) => ({ ...current, [inquiryId]: '' }))
      showNotice('success', 'Private reply sent.')
    } catch (err) {
      showNotice('error', err.message || 'Could not send private reply.')
    } finally {
      setReplyBusyId('')
    }
  }

  function openTipModal(presetAmount = null) {
    setSupportError('')
    const gifts = room?.gifts || []
    if (presetAmount != null) {
      const sponsorGift = gifts.find((g) => g.custom_amount) || gifts.find((g) => g.id === 'talent-sponsor') || null
      if (sponsorGift) {
        setSelectedGift(sponsorGift)
        setCustomAmount(String(presetAmount))
      }
    }
    setSupportOpen(true)
  }

  async function sendSupport() {
    if (!selectedGift) return
    setBusy(true)
    setSupportError('')
    try {
      await api.liveAction({
        action: 'send_support',
        stream_id: id,
        gift_id: selectedGift.id,
        custom_amount: selectedGift.custom_amount ? Number(customAmount) : undefined,
        idempotency_key: makeKey(),
      })
      setAnimation(selectedGift)
      setTimeout(() => setAnimation(null), 1800)
      setSupportOpen(false)
      setSelectedGift(null)
      setCustomAmount('')
      showNotice('success', 'Tip sent to Talent.')
      await Promise.all([load(), refreshUser()])
    } catch (err) {
      setSupportError(err.message || 'Could not complete tip.')
    } finally {
      setBusy(false)
    }
  }

  async function proceedWithHat(hatSummary) {
    if (!hatSummary?.id || bookingBusy) return
    setBookingBusy(true)
    setHatPickerOpen(false)
    try {
      const data = await api.getHat(hatSummary.id)
      const freshHat = data?.hat || data || hatSummary
      const usesNegotiationPricing = freshHat.price_type === 'range' || Boolean(freshHat.price_negotiable)
      setBookingHat(freshHat)
      if (usesNegotiationPricing) {
        setProposalHat(freshHat)
        return
      }
      await bookHat(freshHat, navigate, null, (err) => {
        showNotice('error', err?.message || 'Could not start booking.')
      })
    } catch (err) {
      showNotice('error', err.message || 'Could not load Hat details for booking.')
    } finally {
      setBookingBusy(false)
    }
  }

  function handleBookClick() {
    const hats = room?.host_hats || []
    if (!hats.length) {
      showNotice('error', 'This Talent does not have an active Talent Hat open for booking right now.')
      return
    }
    if (hats.length === 1) {
      proceedWithHat(hats[0])
      return
    }
    setHatPickerOpen(true)
  }

  async function endLive() {
    if (!confirm('End this Live?')) return
    setBusy(true)
    try {
      await clearLivePublisher(id)
      sessionStorage.removeItem(`chombutar-live-publisher:${id}`)
      await api.liveAction({ action: 'end_stream', stream_id: id })
      setPublisherConnection('ended')
      await load()
      await refreshUser()
    } catch (err) {
      setError(err.message || 'Could not end Live cleanly.')
    } finally {
      setBusy(false)
    }
  }

  function toggleTrack(kind) {
    const publisher = getLivePublisher(id)
    const track = publisher?.mediaStream?.getTracks?.().find((item) => item.kind === kind)
    if (!track) {
      setError('This browser no longer has the active Live capture session. Return to Live and start a new broadcast.')
      return
    }
    track.enabled = !track.enabled
    setLocalMedia((state) => ({ ...state, [kind === 'audio' ? 'mic' : 'camera']: track.enabled }))
  }

  if (loading) return <><CompactPageHeader title="Live Room"/><p className="text-center text-black/40 py-16 text-[13px] font-medium">Loading Live…</p></>
  if (error && !room) return <><CompactPageHeader title="Live Room"/><p className="text-center text-red-600 py-16 text-[13px] font-medium">{error}</p></>
  if (!room) return <><CompactPageHeader title="Live Room"/><p className="text-center text-red-600 py-16 text-[13px] font-medium">Live not found.</p></>

  const isLive = ['live', 'reconnecting'].includes(room.status)
  const canInquire = ['starting', 'live', 'reconnecting'].includes(room.status)
  const isFallback = room.media_mode === 'fallback' || room.media_status === 'fallback'
  const fallbackMedia = isHost && isFallback ? getLivePublisher(id)?.mediaStream || null : null
  const feeRate = Number(room.platform_fee_bps || 0) / 100
  const giftAmount = selectedGift?.custom_amount ? Number(customAmount || 0) : Number(selectedGift?.amount || 0)
  const fee = Math.floor((giftAmount * Number(room.platform_fee_bps || 0)) / 10000)
  const sponsorGift = (room.gifts || []).find((g) => g.custom_amount) || (room.gifts || []).find((g) => g.id === 'talent-sponsor') || null
  const quickQuestions = room.quick_questions || []
  const hostHats = room.host_hats || []
  const myRecentEmojis = room.private_emojis?.recent_by_me || []
  const hostEmojiCounts = room.private_emojis?.counts || []
  const hostRecentEmojis = room.private_emojis?.recent || []
  const privateInquiries = room.private_inquiries || []

  const playerMessage = room.media_mode==='livekit'
    ? ({reconnecting:'Reconnecting to LiveKit…',unavailable:'Camera session unavailable.',
        error:'LiveKit playback failed.',loading:'Connecting to LiveKit…'}[playbackState]||'')
    : room.media_mode==='platform'
      ? ({loading:'Loading Live video…',reconnecting:'Waiting for the broadcaster’s connection…',error:'Video playback failed. Try rejoining Live.',ended:'Live has ended.'}[playbackState]||'')
      : playbackMessage(playbackState)

  return (
    <div className="max-w-[780px] mx-auto space-y-4 pb-10 min-w-0" ref={shellRef}>
      <CompactPageHeader title={room.title || 'Live Room'}/>
      <div className="flex items-center gap-3 min-w-0">
        <Link to="/live" aria-label="Back to Live" className="w-9 h-9 shrink-0 rounded-full border-[1.5px] border-black grid place-items-center"><ArrowLeft size={15} /></Link>
        <div className="min-w-0 flex-1 text-[11px] font-semibold text-black/45 truncate">{room.category}</div>
        <span className={`shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full ${isLive ? 'bg-red-600 text-white' : 'bg-black/10 text-black/60'}`}>{room.status === 'reconnecting' ? 'RECONNECTING…' : room.status.toUpperCase()}</span>
      </div>

      {error && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] font-semibold text-red-700">{error}</div>}
      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`rounded-2xl border px-4 py-3 text-[12px] font-semibold ${
            notice.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="relative aspect-video rounded-[22px] overflow-hidden bg-black border-[1.5px] border-black">
        {room.status === 'scheduled' || room.status === 'starting' ? <div className="w-full h-full grid place-items-center text-white/70 text-[13px] font-semibold">Talent is preparing the Live</div>
          : room.status === 'ended' ? <div className="w-full h-full grid place-items-center text-white/70 text-[13px] font-semibold">Live has ended</div>
            : room.status === 'failed' ? <div className="w-full h-full grid place-items-center text-red-300 text-[13px] font-semibold">Live stream failed</div>
              : isFallback ? <FallbackStage mediaStream={fallbackMedia} isHost={isHost} />
                : room.media_mode==='platform' ? <PlatformLivePlayer id={id}
                    mediaStream={isHost?getLivePublisher(id)?.mediaStream:null} onState={setPlaybackState}/>
                : room.media_mode==='livekit' ? <Suspense fallback={<div className="grid h-full w-full place-items-center text-white">Connecting to LiveKit…</div>}>
                    <LiveKitStage id={id} hostId={room.talent_id} isHost={isHost} onState={setPlaybackState}/>
                  </Suspense>
                : <StreamPlayer src={room.hls_url} quality={quality} onState={setPlaybackState} />}
        {playerMessage && isLive && !isFallback && <div className="absolute left-3 bottom-3 rounded-full bg-black/70 text-white px-3 py-1.5 text-[10px] font-bold">{playerMessage}</div>}
        {animation && <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center motion-reduce:hidden"><div className="rounded-full bg-black/75 text-white px-5 py-2.5 text-[13px] font-bold shadow-xl animate-bounce">{animation.icon} {animation.name}</div></div>}
        <button onClick={() => shellRef.current?.requestFullscreen?.()} aria-label="Fullscreen" className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/60 text-white grid place-items-center"><Maximize size={15} /></button>
      </div>

      <div className="bg-white rounded-[20px] border-[1.5px] border-black p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
          <div className="min-w-0 flex-1">
            <UserIdentity user={room} />
          </div>
          <div className="flex items-center gap-3 text-[11px] font-bold text-black/55 shrink-0">
            <span className="flex items-center gap-1"><Users size={13} /> {room.viewer_count || 0} watching</span>
            {typeof room.keepup_count === 'number' && room.keepup_count > 0 && (
              <span>{room.keepup_count} KeepUp</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={likeLive}
            disabled={!isLive || likeBusy}
            aria-pressed={Boolean(room.liked_by_me)}
            aria-label={room.liked_by_me ? 'Unlike Live' : 'Like Live'}
            className={`h-10 px-4 rounded-full border-[1.5px] text-[12px] font-bold flex items-center gap-1.5 transition disabled:opacity-50 ${
              room.liked_by_me ? 'border-red-500 bg-red-50 text-red-700' : 'border-black bg-white text-black'
            }`}
          >
            <Heart size={14} className={room.liked_by_me ? 'fill-red-500 text-red-500' : ''} /> {room.likes || 0}
          </button>

          {!['ended', 'failed'].includes(room.status) && (
            <button
              type="button"
              onClick={shareLive}
              aria-label="Share Live"
              className="h-10 px-4 rounded-full border-[1.5px] border-black bg-white text-black text-[12px] font-bold flex items-center gap-1.5 hover:bg-black/[0.04]"
            >
              {shareStatus ? <Check size={14} className="text-emerald-700" /> : <Share2 size={14} />}
              <span>{shareStatus || 'Share'}</span>
            </button>
          )}

          {!isHost && (
            <button
              type="button"
              onClick={handleKeepUpToggle}
              disabled={keepUpBusy}
              aria-pressed={Boolean(room.keeping_up)}
              className={`h-10 px-4 rounded-full border-[1.5px] text-[12px] font-bold flex items-center gap-1.5 transition disabled:opacity-50 ${
                room.keeping_up
                  ? 'border-black bg-black text-white'
                  : 'border-black bg-white text-black hover:bg-black/[0.04]'
              }`}
            >
              {room.keeping_up ? <UserCheck size={14} /> : <UserPlus size={14} />}
              <span>{room.keeping_up ? 'Keeping Up' : 'KeepUp'}</span>
            </button>
          )}

          {!isHost && (
            <button
              type="button"
              onClick={handleBookClick}
              disabled={bookingBusy}
              className="h-10 px-4 rounded-full border-[1.5px] border-black bg-[#F7F3EB] text-black text-[12px] font-bold flex items-center gap-1.5 hover:bg-black hover:text-white transition disabled:opacity-50"
            >
              <Briefcase size={14} />
              <span>{bookingBusy ? 'Loading…' : 'Book'}</span>
            </button>
          )}

          {!isHost && isLive && (
            <button
              type="button"
              onClick={() => openTipModal()}
              className="h-10 px-4 rounded-full bg-[#0A13E6] text-white text-[12px] font-bold flex items-center gap-1.5"
            >
              <GiftIcon size={14} />
              <span>Tip / Support</span>
            </button>
          )}

          {isHost && isLive && room.media_mode!=='cloudinary' && <>
            <button type="button" onClick={() => toggleTrack('audio')} aria-label={localMedia.mic ? 'Mute microphone' : 'Unmute microphone'} className="h-10 px-3 rounded-full border border-black/20 text-[12px] font-bold">{localMedia.mic ? <Mic size={14} /> : <MicOff size={14} />}</button>
            <button type="button" onClick={() => toggleTrack('video')} aria-label={localMedia.camera ? 'Turn off camera' : 'Turn on camera'} className="h-10 px-3 rounded-full border border-black/20 text-[12px] font-bold">{localMedia.camera ? <Camera size={14} /> : <VideoOff size={14} />}</button>
            <button type="button" onClick={endLive} disabled={busy} className="h-10 px-4 rounded-full bg-red-600 text-white text-[12px] font-bold">End Live</button>
          </>}
        </div>

        {isHost && <p className={`text-[11px] font-bold ${publisherConnection === 'failed' ? 'text-red-600' : 'text-black/50'}`}>{room.media_mode==='cloudinary'
          ? room.status==='live'?'Cloudinary RTMP broadcast connected':'Cloudinary is waiting for RTMP video'
          : isFallback?'Serverless fallback • camera stays on this device':publisherLabel(publisherConnection)}</p>}
        {isFallback ? (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold"><Wifi size={13} /><span className="rounded-full border border-black/15 px-3 py-1.5">Temporary preview mode</span><span className="text-[9px] text-black/35 ml-auto">{realtimeState === 'connected' ? 'Live updates connected' : 'Live updates via polling'}</span></div>
        ) : room.media_mode==='platform' ? (
          <p className="text-[11px] text-black/55">Live video and sound · short broadcast delay</p>
        ) : room.media_mode==='livekit' ? (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold"><Wifi size={13}/><span>LiveKit adaptive quality</span><span className="text-[9px] text-black/35 ml-auto">{realtimeState === 'connected' ? 'Live updates connected' : 'Live updates via polling'}</span></div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold"><Wifi size={13} /><span>Quality</span>{[['auto','Auto'],['data_saver','Data Saver'],['high','High Quality']].map(([value,label]) => <button key={value} onClick={() => setQuality(value)} className={`px-3 py-1.5 rounded-full border ${quality === value ? 'bg-black text-white border-black' : 'border-black/15'}`}>{label}</button>)}<span className="text-[9px] text-black/35 ml-auto">{realtimeState === 'connected' ? 'Live updates connected' : 'Live updates via polling'}</span></div>
        )}
      </div>

      {isHost&&room.media_mode==='cloudinary'&&!['ended','failed'].includes(room.status)&&<CloudinaryBroadcastSetup
        id={id} status={room.status} onRefresh={()=>load().catch(err=>setError(err.message||'Could not check Live status.'))}/>}
      {isHost&&room.media_mode==='cloudinary'&&room.status==='starting'&&<button type="button"
        onClick={endLive} disabled={busy}
        className="min-h-11 rounded-full border border-red-300 px-4 text-[12px] font-bold text-red-700 disabled:opacity-50">
        Cancel broadcast setup
      </button>}

      {isHost && <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{[
        ['Today’s Live Earnings', money(room.earnings?.today_net_earnings)],
        ['Total Gifts & Tips', room.earnings?.total_gifts || 0],
        ['Gross Support', money(room.earnings?.gross_support)],
        ['Platform Fee', money(room.earnings?.platform_fee)],
        ['Private Shares', room.share_count ?? 0],
        ['Private Emojis', room.private_emojis?.total ?? 0],
      ].map(([label,value]) => <div key={label} className="rounded-[18px] border border-black/10 bg-white p-3 min-w-0"><p className="text-[10px] font-bold text-black/45 truncate">{label}</p><p className="text-[16px] font-bold mt-1">{value}</p></div>)}</div>}

      {/* Private Engagement Section — Strictly 1-to-1 Host <-> Viewer, zero public chat */}
      <section aria-label="Private to host" className="bg-white rounded-[20px] border-[1.5px] border-black p-4 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-full bg-black text-white grid place-items-center shrink-0"><Lock size={13} /></span>
            <div className="min-w-0">
              <h2 className="text-[13px] font-black">Private to Host</h2>
              <p className="text-[11px] font-medium text-black/50">No public chat — emojis and inquiries are visible only to the host.</p>
            </div>
          </div>
          {room.session_context?.matching_hat_title && (
            <span className="text-[10px] font-bold rounded-full bg-[#F7F3EB] border border-black/15 px-2.5 py-1 text-black/75 max-w-full truncate">
              Hat: {room.session_context.matching_hat_title}
            </span>
          )}
        </div>

        {!isHost ? (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-black/70">Send private emoji</p>
                {emojiNotice && <span role="status" className="text-[10.5px] font-semibold text-emerald-700">{emojiNotice}</span>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PRIVATE_LIVE_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    disabled={!isLive || Boolean(emojiBusy)}
                    onClick={() => handlePrivateEmoji(emoji)}
                    aria-label={`Send private emoji ${emoji}`}
                    className="h-9 min-w-9 px-2.5 rounded-full border border-black/15 bg-[#F7F3EB] text-[15px] hover:border-black transition disabled:opacity-40"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              {myRecentEmojis.length > 0 && (
                <p className="text-[10.5px] font-medium text-black/45">
                  Sent privately by you: {myRecentEmojis.slice(0, 8).map((item) => item.emoji).join(' ')}
                </p>
              )}
            </div>

            {quickQuestions.length > 0 && (
              <div className="space-y-2 border-t border-black/10 pt-3">
                <p className="text-[11px] font-bold text-black/70 flex items-center gap-1.5">
                  <Sparkles size={12} className="text-[#0A13E6]" />
                  <span>Quick questions for {room.category || 'this Live'}</span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {quickQuestions.map((question) => {
                    const selected = quickQuestionId === question.id
                    return (
                      <button
                        key={question.id}
                        type="button"
                        disabled={!canInquire || inquiryBusy}
                        onClick={() => applyQuickQuestion(question)}
                        className={`text-left rounded-full border px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-45 max-w-full ${
                          selected
                            ? 'border-[#0A13E6] bg-blue-50 text-[#0A13E6]'
                            : 'border-black/15 bg-white text-black/75 hover:border-black'
                        }`}
                      >
                        {question.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <form onSubmit={submitPrivateInquiry} className="space-y-2 border-t border-black/10 pt-3">
              <label className="block text-[11px] font-bold text-black/70">
                Inquire privately with {room.full_name || `@${room.username}`}
                <textarea
                  rows={2}
                  maxLength={500}
                  disabled={!canInquire || inquiryBusy}
                  value={inquiryBody}
                  onChange={(e) => {
                    setInquiryBody(e.target.value)
                    if (!e.target.value.trim()) setQuickQuestionId(null)
                  }}
                  placeholder={canInquire ? 'Ask about availability, scope, pricing, or booking…' : 'Inquiries are closed because this Live ended.'}
                  className="mt-1.5 w-full min-w-0 resize-none rounded-[14px] border-[1.5px] border-black/20 bg-white p-3 text-[12px] outline-none focus:border-black disabled:bg-black/[0.03]"
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium text-black/45">Only the host sees this message.</span>
                <button
                  type="submit"
                  disabled={!canInquire || inquiryBusy || !inquiryBody.trim()}
                  className="h-9 px-4 rounded-full bg-black text-white text-[11.5px] font-bold flex items-center gap-1.5 disabled:opacity-40"
                >
                  <Send size={12} />
                  <span>{inquiryBusy ? 'Sending…' : 'Send private inquire'}</span>
                </button>
              </div>
            </form>

            {privateInquiries.length > 0 && (
              <div className="space-y-2 border-t border-black/10 pt-3">
                <p className="text-[11px] font-bold text-black/70 flex items-center gap-1.5">
                  <MessageSquare size={12} />
                  <span>Your Private Inquiries</span>
                </p>
                <div className="space-y-2">
                  {privateInquiries.map((item) => (
                    <div key={item.id} className="rounded-[14px] border border-black/10 bg-[#F7F3EB] p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[12px] font-semibold text-black break-words min-w-0">{item.body}</p>
                        <span className="shrink-0 text-[10px] font-medium text-black/45">{formatClockTime(item.created_at)}</span>
                      </div>
                      {item.reply_body ? (
                        <div className="rounded-[10px] bg-white border border-black/10 px-2.5 py-2 text-[11.5px]">
                          <span className="font-bold text-[#0A13E6]">Host reply: </span>
                          <span className="text-black/80 break-words">{item.reply_body}</span>
                        </div>
                      ) : (
                        <p className="text-[10.5px] font-medium text-black/45">Awaiting host reply</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-[11px] font-bold text-black/70">Private Reactions Received</p>
              {hostEmojiCounts.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {hostEmojiCounts.map((entry) => (
                    <span key={entry.emoji} className="rounded-full border border-black/10 bg-[#F7F3EB] px-3 py-1 text-[12px] font-bold">
                      {entry.emoji} {entry.count}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-black/40">No private emojis yet.</p>
              )}
              {hostRecentEmojis.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {hostRecentEmojis.slice(0, 6).map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-2 text-[11px]">
                      <UserIdentity user={senderIdentity(item)} layout="inline" avatarClassName="w-6 h-6" nameClassName="font-bold text-[11px]" usernameClassName="text-[10px] text-black/45" />
                      <span className="shrink-0 text-[14px]">{item.emoji}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-black/10 pt-3">
              <p className="text-[11px] font-bold text-black/70">Private Inquiries Inbox ({privateInquiries.length})</p>
              {privateInquiries.length > 0 ? (
                <div className="space-y-2.5">
                  {privateInquiries.map((item) => (
                    <div key={item.id} className="rounded-[14px] border border-black/10 bg-[#F7F3EB] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <UserIdentity user={senderIdentity(item)} layout="inline" avatarClassName="w-6 h-6" nameClassName="font-bold text-[11px]" usernameClassName="text-[10px] text-black/45" />
                        <span className="shrink-0 text-[10px] font-medium text-black/45">{formatClockTime(item.created_at)}</span>
                      </div>
                      <p className="text-[12px] font-semibold text-black break-words">{item.body}</p>
                      {item.reply_body ? (
                        <div className="rounded-[10px] bg-white border border-black/10 px-2.5 py-2 text-[11.5px]">
                          <span className="font-bold text-[#0A13E6]">Your private reply: </span>
                          <span className="text-black/80 break-words">{item.reply_body}</span>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <input
                            type="text"
                            maxLength={500}
                            value={replyDrafts[item.id] || ''}
                            onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            placeholder="Reply privately to this viewer…"
                            className="h-9 min-w-0 flex-1 rounded-full border border-black/20 bg-white px-3 text-[11.5px] outline-none focus:border-black"
                          />
                          <button
                            type="button"
                            disabled={replyBusyId === item.id || !String(replyDrafts[item.id] || '').trim()}
                            onClick={() => submitPrivateReply(item.id)}
                            className="h-9 px-3.5 rounded-full bg-black text-white text-[11px] font-bold disabled:opacity-40 shrink-0"
                          >
                            {replyBusyId === item.id ? 'Sending…' : 'Reply privately'}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-black/40">No private viewer inquiries yet.</p>
              )}
            </div>
          </div>
        )}
      </section>

      {isHost && room.gift_breakdown?.length > 0 && <section className="bg-white rounded-[20px] border border-black/10 p-4"><h2 className="text-[13px] font-bold mb-3">Gift Breakdown</h2><div className="flex flex-wrap gap-2">{room.gift_breakdown.map((gift) => <div key={gift.id} className="rounded-full bg-black/[0.04] px-3 py-2 text-[11px] font-semibold">{gift.icon} {gift.name} × {gift.count} · {money(gift.gross_amount)}</div>)}</div></section>}

      <div className="grid sm:grid-cols-2 gap-3">
        <section className="bg-white rounded-[20px] border border-black/10 p-4 min-w-0">
          <h2 className="text-[13px] font-bold mb-3">Recent Support</h2>
          <div className="space-y-3">{(room.recent_support || []).map((support) => <div key={support.id} className="flex items-center justify-between gap-3"><UserIdentity user={supportIdentity(support)} layout="inline" avatarClassName="w-7 h-7" nameClassName="font-bold text-[11px]" usernameClassName="text-[10px] font-semibold text-black/45" /><span className="shrink-0 text-[10px] font-semibold text-black/55">{support.icon} {support.gift_name} · {money(support.gross_amount)}</span></div>)}{!room.recent_support?.length && <p className="text-[11px] text-black/40">No support yet.</p>}</div>
        </section>
        <section className="bg-white rounded-[20px] border border-black/10 p-4 min-w-0">
          <h2 className="text-[13px] font-bold mb-3">Top Supporters</h2>
          <div className="space-y-3">{(room.top_supporters || []).map((supporter,index) => <div key={supporter.id} className="flex items-center justify-between gap-3"><div className="flex items-center gap-2 min-w-0"><span className="text-[10px] font-bold text-black/40">{index+1}.</span><UserIdentity user={supporter} layout="inline" avatarClassName="w-7 h-7" nameClassName="font-bold text-[11px]" usernameClassName="text-[10px] font-semibold text-black/45" /></div><span className="shrink-0 text-[10px] font-bold">{money(supporter.amount)}</span></div>)}{!room.top_supporters?.length && <p className="text-[11px] text-black/40">No supporters yet.</p>}</div>
        </section>
      </div>

      {supportOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Tip or Support Talent" onClick={() => setSupportOpen(false)}>
          <div className="w-full sm:max-w-[520px] max-h-[84vh] overflow-y-auto rounded-t-[26px] sm:rounded-[26px] bg-white p-4 space-y-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-bold">Tip & Support Talent</h2>
                <p className="text-[11px] text-black/45 font-medium">Real wallet transfer, credited to the Talent’s withdrawable balance.</p>
              </div>
              <button type="button" onClick={() => setSupportOpen(false)} className="text-[12px] font-bold">Close</button>
            </div>

            {sponsorGift && (
              <div className="space-y-2 rounded-[16px] border border-black/10 bg-[#F7F3EB] p-3">
                <p className="text-[11px] font-bold text-black/70">Quick Tips</p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_TIP_AMOUNTS.map((amount) => {
                    const active = selectedGift?.id === sponsorGift.id && Number(customAmount) === amount
                    return (
                      <button
                        key={amount}
                        type="button"
                        onClick={() => {
                          setSelectedGift(sponsorGift)
                          setCustomAmount(String(amount))
                          setSupportError('')
                        }}
                        className={`h-9 px-3.5 rounded-full border text-[12px] font-bold ${
                          active ? 'border-[#0A13E6] bg-[#0A13E6] text-white' : 'border-black/15 bg-white text-black'
                        }`}
                      >
                        {money(amount)}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {(room.gifts || []).map((gift) => (
                <button
                  key={gift.id}
                  type="button"
                  onClick={() => {
                    setSelectedGift(gift)
                    setSupportError('')
                  }}
                  className={`text-left rounded-[16px] border p-3 ${selectedGift?.id === gift.id ? 'border-[#0A13E6] bg-blue-50' : 'border-black/10'}`}
                >
                  <div className="text-[20px]">{gift.icon}</div>
                  <div className="text-[12px] font-bold mt-1">{gift.name}</div>
                  <div className="text-[10px] text-black/45 mt-0.5">{gift.custom_amount ? 'Custom tip amount' : money(gift.amount)}</div>
                </button>
              ))}
            </div>

            {selectedGift && (
              <div className="rounded-[18px] bg-black/[0.03] p-3 space-y-2">
                <p className="text-[12px] font-bold">{selectedGift.icon} {selectedGift.name}</p>
                <p className="text-[11px] text-black/55">{selectedGift.description}</p>
                {selectedGift.custom_amount && (
                  <input
                    type="number"
                    min="100"
                    max="10000000"
                    step="100"
                    value={customAmount}
                    onChange={(event) => {
                      setCustomAmount(event.target.value)
                      setSupportError('')
                    }}
                    placeholder="Enter tip amount (₦100+)"
                    className="w-full h-10 rounded-xl border border-black/15 px-3 text-[12px]"
                  />
                )}
                <div className="flex justify-between text-[11px]"><span>Amount</span><b>{money(giftAmount)}</b></div>
                <div className="flex justify-between text-[11px]"><span>Platform fee ({feeRate}%)</span><b>{money(fee)}</b></div>
                <div className="flex justify-between text-[11px]"><span>Talent receives</span><b>{money(Math.max(0, giftAmount - fee))}</b></div>
                {supportError && <p role="alert" className="text-[11.5px] font-semibold text-red-600">{supportError}</p>}
                <button
                  type="button"
                  onClick={sendSupport}
                  disabled={busy || giftAmount < 100}
                  className="w-full h-11 rounded-full bg-[#0A13E6] text-white text-[12px] font-bold disabled:opacity-40"
                >
                  {busy ? 'Sending…' : `Confirm ${selectedGift.custom_amount ? 'Tip' : 'Support'}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {hatPickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Choose a Talent Hat to book" onClick={() => setHatPickerOpen(false)}>
          <div className="w-full max-w-[440px] max-h-[80vh] overflow-y-auto rounded-[24px] border-[1.5px] border-black bg-white p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-black">Book Talent</h2>
                <p className="text-[11.5px] text-black/55">Select which Talent Hat to book from this Live.</p>
              </div>
              <button type="button" onClick={() => setHatPickerOpen(false)} className="text-[12px] font-bold">Close</button>
            </div>
            <div className="space-y-2">
              {hostHats.map((hat) => (
                <button
                  key={hat.id}
                  type="button"
                  onClick={() => proceedWithHat(hat)}
                  className="w-full text-left rounded-[16px] border-[1.5px] border-black/15 hover:border-black p-3.5 space-y-1 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-black text-black truncate">{hat.hat_title}</span>
                    <span className="shrink-0 text-[12px] font-bold text-[#0A13E6]">{formatPrice(hat, hat.currency || 'NGN')}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-black/55">
                    <span>{hat.category}</span>
                    {hat.delivery_mode && <span>· {hat.delivery_mode}</span>}
                    {hat.price_type === 'range' || hat.price_negotiable ? <span>· Range / Proposal</span> : <span>· Fixed Price</span>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <NegotiationProposalModal
        open={Boolean(proposalHat)}
        min={proposalHat?.price_min}
        max={proposalHat?.price_max}
        currency={proposalHat?.currency || 'NGN'}
        payUnit={proposalHat?.rate_unit === 'custom' ? proposalHat?.rate_unit_custom : proposalHat?.rate_unit}
        actionLabel="Send proposal & book"
        onCancel={() => setProposalHat(null)}
        onSubmit={async (proposal) => {
          const targetHat = proposalHat || bookingHat
          if (!targetHat?.id) return null
          const res = await api.createEscrow({
            hat_id: targetHat.id,
            proposed_amount: proposal.amount,
            proposal_message: proposal.message || '',
          })
          setProposalHat(null)
          navigate('/deals?role=client&tab=outgoing', { state: { bookingId: res.escrow.id } })
          return res
        }}
      />
    </div>
  )
}
