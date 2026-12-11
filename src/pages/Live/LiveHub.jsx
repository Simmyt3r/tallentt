// Path: src/pages/Live/LiveHub.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Camera,
  ChevronRight,
  Clapperboard,
  Clock,
  Mic,
  Radio,
  Search,
  ShieldAlert,
  Trophy,
  Users,
  Wifi,
  X,
} from 'lucide-react'
import { api } from '../../lib/api'
import CompactPageHeader from '../../components/CompactPageHeader.jsx'
import { useAuth } from '../../context/AuthContext'
import UserIdentity from '../../components/UserIdentity'
import { Avatar } from '../../components/bentoCardShared'
import { getPrimaryIdentity, resolveIdentity } from '../../lib/profile.js'
import { getLiveMedia, startWhipBroadcast } from '../../lib/liveBroadcast'
import { clearLivePublisher, setLivePublisher } from '../../lib/liveSession'
import { platformRecordingType, startPlatformBroadcast } from '../../lib/platformLiveBroadcast.js'
import LivePopupModal from './LivePopupModal.jsx'
import StageCompetitions from './StageCompetitions.jsx'
import StageGames from './StageGames.jsx'

const LIVE_READINESS_HELP = {
  unconfigured: 'The production media relay has not been connected. Configure LIVE_MEDIA_SERVER_URL, LIVE_WHIP_URL and LIVE_HLS_BASE_URL.',
  incomplete: 'The production Live relay requires all three media URLs. Check your deployment environment.',
  invalid: 'The media URL configuration is invalid or uses insecure HTTP. WHIP and HLS must be HTTPS in production.',
  health_http_error: 'The media health endpoint returned an error. Check the exact health-check path and relay availability.',
  unexpected_health_response: 'The media health URL returned an HTML page instead of a media service health response.',
  unreachable: 'Vercel cannot reach the media relay. Check its deployment, hostname, TLS and firewall.',
  preflight_failed: 'The app could not verify Live readiness. Check your connection, session and deployment status.',
  cloudinary_unconfigured: 'Configure Cloudinary API keys and enable Live Streaming.',
  cloudinary_unavailable: 'Cloudinary Live Streaming is unavailable. Check your account permissions and subscription.',
  livekit_unconfigured: 'Configure LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET and LIVE_VIDEO_PROVIDER=livekit in Vercel.',
  livekit_unavailable: 'LiveKit Cloud cannot be reached or the credentials are not valid. Check your LiveKit project settings.',
}

const CATEGORIES = ['Music', 'Dance', 'Comedy', 'Fashion', 'Acting', 'Modeling', 'Art & Design', 'Writing', 'Photography', 'Content Creation', 'Sports', 'Other']

const GALLERY_TABS = [
  { id: 'replays', label: '7-Day Replays' },
  { id: 'bento_clips', label: '60s Bento Clips' },
  { id: 'all', label: 'All Sessions' },
]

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

export default function LiveHub() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const activePanel = searchParams.get('panel')

  const previewRef = useRef(null)
  const handedOffRef = useRef(false)

  // Live subscribers strip (Messenger-style horizontal row)
  const [liveSubscribers, setLiveSubscribers] = useState([])
  const [subscribersLoading, setSubscribersLoading] = useState(true)
  const [subscribersError, setSubscribersError] = useState('')
  const [subscribersRetry, setSubscribersRetry] = useState(0)
  const [subscriberSearch, setSubscriberSearch] = useState('')
  const [subscriberCategory, setSubscriberCategory] = useState('All')

  // Gallery popup state (7-Day Replays, 60s Bento Clips, All Sessions)
  const [galleryTab, setGalleryTab] = useState('replays')
  const [galleryCategory, setGalleryCategory] = useState('All')
  const [galleryRooms, setGalleryRooms] = useState([])
  const [bentoClips, setBentoClips] = useState([])
  const [galleryLoading, setGalleryLoading] = useState(false)
  const [galleryError, setGalleryError] = useState('')
  const [galleryRetry, setGalleryRetry] = useState(0)

  // Live broadcast (camera / RTMP) setup state
  const [mediaReadiness, setMediaReadiness] = useState(null)
  const [previewLoading, setPreviewLoading] = useState(false)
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

  const canGoLive = ['talent', 'dual'].includes(user?.role)
  const liveRestrictedUntil = moderation?.live_restricted_until || null
  const isLiveRestricted = Boolean(liveRestrictedUntil && new Date(liveRestrictedUntil).getTime() > Date.now())

  useEffect(() => {
    let cancelled = false
    const loadSubscribers = async () => {
      try {
        const data = await api.getLiveRooms({ filter: 'live_now' })
        if (!cancelled) {
          setLiveSubscribers(data.rooms || [])
          setSubscribersError('')
        }
      } catch (err) {
        if (!cancelled) setSubscribersError(err?.message || 'Could not load Live subscribers.')
      } finally {
        if (!cancelled) setSubscribersLoading(false)
      }
    }
    setSubscribersLoading(true)
    loadSubscribers()
    const timer = setInterval(loadSubscribers, 12000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [subscribersRetry])

  useEffect(() => {
    if (activePanel !== 'gallery') return undefined
    let cancelled = false
    const loadGallery = async () => {
      try {
        if (galleryTab === 'bento_clips') {
          const clipsRes = await api.getLiveBentoClips()
          if (!cancelled) {
            setBentoClips(clipsRes.clips || [])
            setGalleryError('')
          }
        } else {
          const data = await api.getLiveRooms({
            filter: galleryTab,
            category: galleryCategory !== 'All' ? galleryCategory : undefined,
          })
          if (!cancelled) {
            setGalleryRooms(data.rooms || [])
            setGalleryError('')
          }
        }
      } catch (err) {
        if (!cancelled) setGalleryError(err?.message || 'Could not load Gallery.')
      } finally {
        if (!cancelled) setGalleryLoading(false)
      }
    }
    setGalleryLoading(true)
    loadGallery()
    return () => {
      cancelled = true
    }
  }, [activePanel, galleryTab, galleryCategory, galleryRetry])

  useEffect(() => {
    let active = true
    api
      .getLiveMediaStatus()
      .then((value) => {
        if (active) setMediaReadiness(value)
      })
      .catch(() => {
        if (active) setMediaReadiness({ broadcast_ready: false, reason: 'preflight_failed' })
      })
    api
      .getMyLiveModeration()
      .then((value) => {
        if (active) setModeration(value)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  useEffect(() => () => {
    if (!handedOffRef.current) media?.getTracks().forEach((track) => track.stop())
  }, [media])

  useEffect(() => {
    if (previewRef.current && media) previewRef.current.srcObject = media
  }, [media, creating])

  const closePreview = useCallback(() => {
    setMedia((current) => {
      current?.getTracks().forEach((track) => track.stop())
      return null
    })
    setCreating(false)
    setStarting(false)
    setConnectionStatus('idle')
    setError('')
  }, [])

  // Stop camera preview automatically if user leaves the Live broadcast popup (e.g. via device Back)
  useEffect(() => {
    if (activePanel !== 'broadcast' && (creating || media)) {
      closePreview()
    }
  }, [activePanel, creating, media, closePreview])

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

  const openPreview = useCallback(async () => {
    setPreviewLoading(true)
    // Verify at the moment the user starts. A cached false result from page
    // load must not lock out a server that was brought online afterward.
    let readiness
    try {
      readiness = await api.getLiveMediaStatus()
      setMediaReadiness(readiness)
    } catch {
      readiness = { broadcast_ready: false, reason: 'preflight_failed' }
      setMediaReadiness(readiness)
    }
    if (readiness.broadcast_ready && readiness.mode === 'cloudinary') {
      setError('')
      setConnectionStatus('ready')
      handedOffRef.current = false
      setMedia(null)
      setCreating(true)
      setPreviewLoading(false)
      return
    }
    if (!readiness.broadcast_ready) {
      setError(readiness.message || LIVE_READINESS_HELP[readiness.reason] || 'Browser broadcasting is unavailable until the media relay is ready.')
      setPreviewLoading(false)
      return
    }
    setError('')
    setConnectionStatus('preview')
    handedOffRef.current = false
    try {
      if (readiness.mode === 'platform') platformRecordingType()
      const stream = await getLiveMedia()
      setMedia(stream)
      setCreating(true)
      await refreshDevices()
    } catch (err) {
      setConnectionStatus('failed')
      setError(err?.message || 'Could not access the camera or microphone.')
    } finally {
      setPreviewLoading(false)
    }
  }, [])

  // When Live broadcast popup opens, prepare camera preview for eligible broadcasters
  useEffect(() => {
    if (activePanel === 'broadcast' && canGoLive && !isLiveRestricted && !creating) {
      void openPreview()
    }
  }, [activePanel, canGoLive, isLiveRestricted, creating, openPreview])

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

  async function goLive(event) {
    event.preventDefault()
    if ((!media && mediaReadiness?.mode !== 'cloudinary') || starting) return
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
      if (created.media_mode === 'cloudinary') {
        handedOffRef.current = true
        navigate(`/live/stage/${streamId}`, { state: { isHost: true, mediaMode: 'cloudinary' } })
      } else if (created.media_mode === 'platform') {
        publisher = await startPlatformBroadcast({ streamId, mediaStream: media, onConnectionState: setConnectionStatus })
        setLivePublisher(streamId, publisher)
        handedOffRef.current = true
        navigate(`/live/stage/${streamId}`, { state: { isHost: true, mediaMode: 'platform' } })
      } else if (created.media_mode === 'livekit') {
        const { startLivekitBroadcast } = await import('../../lib/livekitBroadcast.js')
        publisher = await startLivekitBroadcast({
          url: created.url,
          token: created.token,
          mediaStream: media,
          onConnectionState: setConnectionStatus,
        })
        setLivePublisher(streamId, publisher)
        // Provider track registration can lag a successful client publish briefly.
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            await api.liveAction({ action: 'mark_live', stream_id: streamId })
            break
          } catch (err) {
            if (err.status !== 409 || attempt === 3) throw err
            await new Promise((resolve) => setTimeout(resolve, 700))
          }
        }
        handedOffRef.current = true
        sessionStorage.setItem(`chombutar-live-publisher:${streamId}`, 'livekit')
        navigate(`/live/stage/${streamId}`, { state: { isHost: true, mediaMode: 'livekit' } })
      } else {
        publisher = await startWhipBroadcast({
          ingestUrl: created.ingest_url,
          publishToken: created.publish_token,
          mediaStream: media,
          onConnectionState: setConnectionStatus,
        })
        setLivePublisher(streamId, publisher)
        await api.liveAction({ action: 'mark_live', stream_id: streamId })
        handedOffRef.current = true
        sessionStorage.setItem(`chombutar-live-publisher:${streamId}`, 'mediamtx')
        navigate(`/live/stage/${streamId}`, { state: { isHost: true, mediaMode: 'mediamtx' } })
      }
    } catch (err) {
      if (streamId) {
        if (['cloudinary', 'livekit', 'platform'].includes(createdMode))
          await api.liveAction({ action: 'end_stream', stream_id: streamId }).catch(() => {})
        else await api.liveAction({ action: 'publisher_state', stream_id: streamId, state: 'failed' }).catch(() => {})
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

  function openPanel(panel) {
    navigate(`/live?panel=${encodeURIComponent(panel)}`, {
      state: { popupFromLive: true },
    })
  }

  function closePopup() {
    closePreview()
    if (location.state?.popupFromLive) {
      navigate(-1)
    } else {
      navigate('/live', { replace: true })
    }
  }

  const visibleSubscribers = useMemo(() => {
    const q = subscriberSearch.trim().toLowerCase()
    return liveSubscribers.filter((room) => {
      if (subscriberCategory !== 'All' && String(room.category || '') !== subscriberCategory) {
        return false
      }
      if (!q) return true
      return [room.title, room.category, room.username, room.full_name, room.host_username]
        .some((value) => String(value ?? '').toLowerCase().includes(q))
    })
  }, [liveSubscribers, subscriberSearch, subscriberCategory])

  const visibleClips = useMemo(() => {
    if (galleryCategory === 'All') return bentoClips
    const catLower = galleryCategory.toLowerCase()
    return bentoClips.filter((clip) => !clip.hat_title || String(clip.title || '').toLowerCase().includes(catLower))
  }, [bentoClips, galleryCategory])

  const popupTitle =
    activePanel === 'broadcast'
      ? mediaReadiness?.mode === 'cloudinary'
        ? 'RTMP Live broadcast'
        : 'Live broadcast'
      : activePanel === 'competitions'
        ? 'Stage challenge'
        : activePanel === 'games'
          ? 'Game challenge'
          : activePanel === 'gallery'
            ? 'Gallery'
            : ''

  return (
    <div className="max-w-[920px] mx-auto space-y-6 pb-10">
      <CompactPageHeader title="ChombuTar Live" icon={Radio} showSearch={false} />

      {/* Live Subscribers Horizontal Strip + Dedicated Combined Search/Category Filter */}
      <section aria-label="Live subscribers" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-black tracking-tight text-[#111837]">Live subscribers</h2>
            <span className="text-[12px] font-bold tabular-nums text-black/50">
              ({visibleSubscribers.length})
            </span>
          </div>

          <div
            role="search"
            aria-label="Filter live subscribers"
            className="flex w-full sm:w-auto sm:min-w-[360px] items-center overflow-hidden rounded-2xl border border-black/15 bg-white focus-within:border-[#0A13E6] focus-within:ring-2 focus-within:ring-[#0A13E6]/15"
          >
            <label className="relative flex flex-1 min-w-0 items-center">
              <Search size={14} aria-hidden="true" className="ml-3 shrink-0 text-black/45" />
              <span className="sr-only">Search live subscribers</span>
              <input
                type="search"
                value={subscriberSearch}
                onChange={(e) => setSubscriberSearch(e.target.value)}
                placeholder="Search live subscribers…"
                className="h-10 w-full min-w-0 border-0 bg-transparent px-2.5 text-[12.5px] text-black outline-none focus:outline-none focus-visible:outline-none placeholder:text-black/40"
              />
              {subscriberSearch && (
                <button
                  type="button"
                  onClick={() => setSubscriberSearch('')}
                  aria-label="Clear subscriber search"
                  className="mr-1.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-black/45 hover:bg-black/5 hover:text-black"
                >
                  <X size={13} />
                </button>
              )}
            </label>

            <label className="shrink-0 border-l border-black/10">
              <span className="sr-only">Filter live subscribers by category</span>
              <select
                value={subscriberCategory}
                onChange={(e) => setSubscriberCategory(e.target.value)}
                className="h-10 border-0 bg-white px-3 text-[12px] font-semibold text-black outline-none focus:outline-none focus-visible:outline-none cursor-pointer"
              >
                <option value="All">All categories</option>
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {subscribersError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
            <span>Live discovery couldn't be refreshed. {subscribersError}</span>
            <button
              type="button"
              onClick={() => setSubscribersRetry((v) => v + 1)}
              className="min-h-10 rounded-full border border-red-300 bg-white px-4 font-bold"
            >
              Retry loading Live
            </button>
          </div>
        )}

        {subscribersLoading && !liveSubscribers.length && !subscribersError && (
          <div role="status" className="rounded-2xl border border-black/10 bg-white px-4 py-5 text-[12px] text-black/50">
            Checking live subscribers…
          </div>
        )}

        {!subscribersLoading && !subscribersError && visibleSubscribers.length === 0 && (
          <div className="rounded-2xl border border-black/10 bg-white px-4 py-5 text-[12px] font-medium text-black/55">
            {subscriberSearch.trim() || subscriberCategory !== 'All'
              ? 'No live subscribers match your filter.'
              : 'No subscribers live right now.'}
          </div>
        )}

        {visibleSubscribers.length > 0 && (
          <div
            role="list"
            aria-label="Live subscribers strip"
            className="flex items-start gap-3.5 overflow-x-auto rounded-2xl border border-black/10 bg-white px-4 py-3.5 snap-x"
          >
            {visibleSubscribers.map((room) => {
              const identity = resolveIdentity(room)
              const displayName = getPrimaryIdentity(identity) || room.username || 'Subscriber'
              return (
                <Link
                  key={room.id}
                  role="listitem"
                  to={`/live/stage/${room.id}`}
                  title={`${displayName} — ${room.title || room.category || 'Live'}`}
                  className="group flex w-[82px] shrink-0 snap-start flex-col items-center text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6] rounded-xl py-1"
                >
                  <div className="relative">
                    <div className="rounded-full bg-gradient-to-tr from-[#0A13E6] via-[#4F46E5] to-red-600 p-[2.5px] transition-transform duration-150 group-hover:scale-105">
                      <div className="rounded-full bg-white p-[2px]">
                        <Avatar
                          src={identity.avatarUrl}
                          name={displayName}
                          className="h-14 w-14"
                        />
                      </div>
                    </div>
                    <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-red-600 px-1.5 py-0.5 text-[9px] font-black tracking-wide text-white ring-2 ring-white">
                      LIVE
                    </span>
                  </div>
                  <span className="mt-2 w-full truncate text-[12px] font-bold text-[#111837] group-hover:text-[#0A13E6]">
                    {displayName}
                  </span>
                  <span className="w-full truncate text-[10.5px] font-medium text-black/50">
                    {room.category || 'Live'}
                  </span>
                </Link>
              )
            })}
          </div>
        )}
      </section>

      {/* Three Separate Rectangular Navigation Boxes */}
      <section aria-label="Live sections" className="grid gap-3.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => openPanel('broadcast')}
          className="group flex flex-col justify-between rounded-2xl border-[1.5px] border-black bg-white p-5 text-left transition hover:-translate-y-0.5 hover:border-[#0A13E6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6]"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#0A13E6] text-white">
              <Radio size={20} />
            </span>
            <ChevronRight size={18} className="text-black/35 group-hover:text-[#0A13E6] transition-colors" />
          </div>
          <div className="mt-4 space-y-1">
            <h3 className="text-[16px] font-black text-[#111837] group-hover:text-[#0A13E6]">
              Live broadcast
            </h3>
            <p className="text-[12px] text-black/60">
              {isLiveRestricted
                ? 'Live restricted (7 days)'
                : mediaReadiness?.mode === 'cloudinary'
                  ? 'RTMP & stream key setup'
                  : 'Go live from your camera'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => openPanel('competitions')}
          className="group flex flex-col justify-between rounded-2xl border-[1.5px] border-black bg-white p-5 text-left transition hover:-translate-y-0.5 hover:border-[#0A13E6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6]"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EEF1FF] text-[#0A13E6]">
              <Trophy size={20} />
            </span>
            <ChevronRight size={18} className="text-black/35 group-hover:text-[#0A13E6] transition-colors" />
          </div>
          <div className="mt-4 space-y-1">
            <h3 className="text-[16px] font-black text-[#111837] group-hover:text-[#0A13E6]">
              Stage competitions
            </h3>
            <p className="text-[12px] text-black/60">
              Game challenge &amp; New stage challenge
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => openPanel('gallery')}
          className="group flex flex-col justify-between rounded-2xl border-[1.5px] border-black bg-white p-5 text-left transition hover:-translate-y-0.5 hover:border-[#0A13E6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6]"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#111837] text-white">
              <Clapperboard size={20} />
            </span>
            <ChevronRight size={18} className="text-black/35 group-hover:text-[#0A13E6] transition-colors" />
          </div>
          <div className="mt-4 space-y-1">
            <h3 className="text-[16px] font-black text-[#111837] group-hover:text-[#0A13E6]">
              Gallery
            </h3>
            <p className="text-[12px] text-black/60">
              7-Day Replays, 60s Bento Clips &amp; sessions
            </p>
          </div>
        </button>
      </section>

      {/* Pop-up Dialog Overlay for Any Clicked Box */}
      {activePanel && ['broadcast', 'competitions', 'games', 'gallery'].includes(activePanel) && (
        <LivePopupModal
          title={popupTitle}
          onClose={closePopup}
          maxWidth={activePanel === 'broadcast' ? 'max-w-[780px]' : 'max-w-[960px]'}
        >
          {activePanel === 'broadcast' && (
            <div className="space-y-4">
              {mediaReadiness?.broadcast_ready && mediaReadiness.mode === 'livekit' && (
                <p role="status" className="rounded-xl bg-blue-50 p-3 text-[12px] text-blue-900">
                  LiveKit Cloud is ready. Allow camera and microphone, preview your video, then select Start Live. No OBS, RTMP key or VPS needed.
                </p>
              )}
              {mediaReadiness?.broadcast_ready && mediaReadiness.mode === 'mediamtx' && (
                <p role="status" className="rounded-xl bg-blue-50 p-3 text-[12px] text-blue-900">
                  Go Live directly with your phone or computer camera. Allow camera and microphone, review the preview, and start streaming. No OBS or stream key required.
                </p>
              )}
              {mediaReadiness?.broadcast_ready && mediaReadiness.mode === 'cloudinary' && (
                <p role="status" className="rounded-xl bg-blue-50 p-3 text-[12px] text-blue-900">
                  Live uses Cloudinary RTMP. Create a room, then start broadcasting from OBS or an RTMP-capable phone app. Your broadcast is marked LIVE only after Cloudinary detects actual video.
                </p>
              )}
              {mediaReadiness?.broadcast_ready === false && (
                <div role="alert" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12px] text-amber-900">
                  <p className="font-bold">Live Broadcast connection unavailable ({mediaReadiness.reason || 'transport not ready'}).</p>
                  <p>{LIVE_READINESS_HELP[mediaReadiness.reason] || 'Video publishing requires a running WHIP/MediaMTX relay and HLS playback endpoint.'}</p>
                  <p className="text-[11px]">A camera preview alone is not a public broadcast. ChombuTar needs a working LiveKit Cloud or MediaMTX connection.</p>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        setMediaReadiness(await api.getLiveMediaStatus())
                      } catch {
                        setMediaReadiness({ broadcast_ready: false, reason: 'preflight_failed' })
                      }
                    }}
                    className="min-h-10 rounded-full border border-amber-400 px-4 font-bold"
                  >
                    Recheck streaming server
                  </button>
                </div>
              )}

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
                            onClick={() => {
                              setAppealTargetId(item.id)
                              setAppealText('')
                            }}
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

              {error && (
                <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] font-semibold text-red-700">
                  {error}
                </div>
              )}

              {!canGoLive ? (
                <div className="rounded-2xl border border-black/10 bg-white p-6 text-center space-y-2">
                  <p className="text-[14px] font-black text-[#111837]">Talent account required to broadcast</p>
                  <p className="text-[12px] text-black/60">
                    Only Talent and Dual accounts can start a Live broadcast. You can watch live subscribers on the main Live page.
                  </p>
                </div>
              ) : isLiveRestricted ? (
                <div className="rounded-2xl border border-amber-200 bg-white p-6 text-center text-[13px] font-bold text-amber-900">
                  Your account has an active 7-day Live restriction.
                </div>
              ) : creating ? (
                <form onSubmit={goLive} className="bg-white border-[1.5px] border-black rounded-[24px] overflow-hidden">
                  <div className="relative aspect-video bg-black">
                    {mediaReadiness?.mode === 'cloudinary' ? (
                      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-white">
                        <Radio size={38} />
                        <p className="text-sm font-bold">Cloudinary RTMP broadcasting</p>
                        <p className="max-w-md text-xs text-white/75">
                          Create the Live room here. Copy your private RTMP server and key into OBS or an RTMP-capable mobile broadcaster to transmit video to viewers.
                        </p>
                      </div>
                    ) : (
                      <video ref={previewRef} autoPlay muted playsInline className="w-full h-full object-cover" />
                    )}
                    <div className="absolute top-3 left-3 rounded-full bg-black/65 text-white px-3 py-1.5 text-[10px] font-bold">
                      {connectionLabel(connectionStatus)}
                    </div>
                  </div>
                  <div className="p-4 grid sm:grid-cols-2 gap-3">
                    <input
                      value={form.title}
                      onChange={(event) => setForm({ ...form, title: event.target.value })}
                      placeholder="Live title"
                      maxLength={120}
                      required
                      className="h-11 rounded-xl border border-black/20 px-3 text-[13px] outline-none focus:border-black"
                    />
                    <select
                      value={form.category}
                      onChange={(event) => setForm({ ...form, category: event.target.value })}
                      className="h-11 rounded-xl border border-black/20 px-3 text-[13px] bg-white"
                    >
                      {CATEGORIES.map((category) => <option key={category}>{category}</option>)}
                    </select>
                    {mediaReadiness?.mode !== 'cloudinary' && (
                      <>
                        <label className="text-[11px] font-bold text-black/55">
                          <span className="flex items-center gap-1 mb-1"><Camera size={12} /> Camera</span>
                          <select
                            disabled={starting}
                            value={form.camera}
                            onChange={(event) => switchDevices({ ...form, camera: event.target.value })}
                            className="w-full h-10 rounded-xl border border-black/20 px-2 bg-white text-[12px] disabled:opacity-50"
                          >
                            <option value="">Default camera</option>
                            {devices.cameras.map((device) => (
                              <option key={device.deviceId} value={device.deviceId}>{device.label || 'Camera'}</option>
                            ))}
                          </select>
                        </label>
                        <label className="text-[11px] font-bold text-black/55">
                          <span className="flex items-center gap-1 mb-1"><Mic size={12} /> Microphone</span>
                          <select
                            disabled={starting}
                            value={form.microphone}
                            onChange={(event) => switchDevices({ ...form, microphone: event.target.value })}
                            className="w-full h-10 rounded-xl border border-black/20 px-2 bg-white text-[12px] disabled:opacity-50"
                          >
                            <option value="">Default microphone</option>
                            {devices.microphones.map((device) => (
                              <option key={device.deviceId} value={device.deviceId}>{device.label || 'Microphone'}</option>
                            ))}
                          </select>
                        </label>
                      </>
                    )}
                    <button
                      disabled={starting}
                      className="sm:col-span-2 h-11 rounded-full bg-[#0A13E6] text-white text-[13px] font-bold flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      <Wifi size={14} />
                      {starting ? 'Connecting Live camera…' : mediaReadiness?.mode === 'cloudinary' ? 'Create RTMP Live room' : 'Start Live'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="rounded-2xl border border-black/10 bg-white p-6 text-center space-y-3">
                  <p className="text-[13px] font-semibold text-black/70">
                    {previewLoading
                      ? 'Opening camera preview…'
                      : 'Prepare your camera and microphone to broadcast live.'}
                  </p>
                  {!previewLoading && (
                    <button
                      type="button"
                      onClick={openPreview}
                      className="min-h-11 rounded-full bg-[#0A13E6] px-6 text-[13px] font-bold text-white"
                    >
                      Enable camera preview
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {activePanel === 'competitions' && (
            <StageCompetitions
              embedded
              onOpenGameChallenge={() => openPanel('games')}
              onClosePopup={closePopup}
            />
          )}

          {activePanel === 'games' && (
            <StageGames
              embedded
              onBackToChallenges={() => navigate('/live?panel=competitions')}
              onClosePopup={closePopup}
            />
          )}

          {activePanel === 'gallery' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label="Gallery collections">
                  {GALLERY_TABS.map((tab) => {
                    const active = galleryTab === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setGalleryTab(tab.id)}
                        className={`min-h-10 px-4 rounded-full text-[12px] font-bold whitespace-nowrap shrink-0 border transition ${
                          active
                            ? 'bg-black text-white border-black'
                            : 'bg-white text-black/75 border-black/15 hover:border-black'
                        }`}
                      >
                        {tab.label}
                      </button>
                    )
                  })}
                </div>

                {galleryTab !== 'bento_clips' && (
                  <label className="text-[11px] font-bold text-black/60 shrink-0">
                    <span className="sr-only">Gallery category</span>
                    <select
                      value={galleryCategory}
                      onChange={(e) => setGalleryCategory(e.target.value)}
                      className="h-10 rounded-full border border-black/15 bg-white px-3.5 text-[12px] font-semibold text-black outline-none focus:border-black"
                    >
                      <option value="All">All categories</option>
                      {CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                    </select>
                  </label>
                )}
              </div>

              {galleryError && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
                  <span>Gallery could not be loaded. {galleryError}</span>
                  <button
                    type="button"
                    onClick={() => setGalleryRetry((v) => v + 1)}
                    className="min-h-10 rounded-full border border-red-300 bg-white px-4 font-bold"
                  >
                    Retry
                  </button>
                </div>
              )}

              {galleryLoading && (
                <p role="status" className="rounded-2xl bg-white p-6 text-center text-[12px] text-black/55">
                  Loading Gallery…
                </p>
              )}

              {galleryTab === 'bento_clips' ? (
                <>
                  {!galleryLoading && !galleryError && !visibleClips.length && (
                    <div className="rounded-[22px] border border-black/10 bg-white p-8 text-center text-[12px] text-black/50 font-medium">
                      No permanent 60-second Bento clips saved yet.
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
                              <Link
                                to={`/live/stage/${clip.stream_id}`}
                                className="inline-flex min-h-9 items-center rounded-full border border-black/15 px-3 text-[11px] font-bold text-black hover:border-black"
                              >
                                View session
                              </Link>
                            )}
                            {clip.hat_id && (
                              <Link
                                to={`/hats/${clip.hat_id}`}
                                className="inline-flex min-h-9 items-center rounded-full bg-black px-3 text-[11px] font-bold text-white"
                              >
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
                  {!galleryLoading && !galleryError && !galleryRooms.length && (
                    <div className="rounded-[22px] border border-black/10 bg-white p-8 text-center text-[12px] text-black/50 font-medium">
                      {galleryTab === 'replays'
                        ? 'No active 7-day replays available right now.'
                        : 'No recorded or active Live sessions right now.'}
                    </div>
                  )}
                  <div className="grid sm:grid-cols-2 gap-3">
                    {galleryRooms.map((room) => (
                      <Link
                        key={room.id}
                        to={`/live/stage/${room.id}`}
                        className="bg-white rounded-[22px] border-[1.5px] border-black p-4 hover:-translate-y-0.5 transition"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <UserIdentity user={room} />
                          <span
                            className={`shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${
                              room.status === 'live'
                                ? 'bg-red-600 text-white'
                                : room.status === 'ended'
                                  ? 'bg-[#F7F3EB] text-black border border-black/15'
                                  : 'bg-black/75 text-white'
                            }`}
                          >
                            {room.status === 'live' ? 'LIVE' : room.status === 'ended' ? 'REPLAY' : room.status.toUpperCase()}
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
                            {room.status === 'ended' ? (
                              <>
                                <Clock size={12} /> 7d window
                              </>
                            ) : (
                              <>
                                <Users size={12} /> {room.viewer_count || 0}
                              </>
                            )}
                          </span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </LivePopupModal>
      )}
    </div>
  )
}
