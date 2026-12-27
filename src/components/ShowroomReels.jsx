import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Flag,
  Heart,
  Maximize2,
  Pause,
  Play,
  Share2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { craftHatPurpose } from '../../shared/hatPurpose.js'
import { getPrimaryIdentity, identityFromHat } from '../lib/profile.js'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary.js'
import { formatEngagementCount } from '../lib/engagementCount.js'

function getPrimaryMedia(item) {
  const media = Array.isArray(item?.media) ? item.media : []
  return media.find((m) => m?.type === 'video' && m?.url) || media.find((m) => m?.url) || null
}

function getReelTitle(item) {
  if (!item) return ''
  if (item.is_entertainment) return item.media?.[0]?.caption || item.hat_title || 'Creative showcase'
  return craftHatPurpose(item) || item.hat_title || item.hat_name || ''
}

function ReelSlide({
  item,
  active,
  muted,
  onMutedChange,
  onLike,
  onShare,
  onView,
  onReport,
  isGuest,
  onGuestGate,
}) {
  const videoRef = useRef(null)
  const [pausedByUser, setPausedByUser] = useState(false)
  const [mediaFailed, setMediaFailed] = useState(false)
  const [flashIcon, setFlashIcon] = useState(null)
  const flashTimer = useRef(0)

  const media = getPrimaryMedia(item)
  const isVideo = media?.type === 'video'
  const isAudio = media?.type === 'audio'
  const videoSrc = isVideo ? cldVideo(media.url, { w: 1080 }) || media.url : ''
  const videoPoster = isVideo ? (media?.poster_url || cldVideoPoster(media.url, { w: 1080, crop: 'limit' }) || undefined) : undefined
  const imageSrc = !isVideo && !isAudio && media?.url ? cldImage(media.url, { w: 1200, crop: 'limit' }) || media.url : ''
  useEffect(() => { setMediaFailed(false) }, [media?.url])
  const owner = identityFromHat(item)
  const ownerName = getPrimaryIdentity(owner)
  const handle = String(item.username || '').replace(/^[@^]+/, '')
  const title = getReelTitle(item)
  const caption = media?.caption && media.caption !== title ? media.caption : ''
  const location = [item.lga, item.country].filter(Boolean).join(', ')
  const avatarUrl = item.owner_avatar_url || item.avatar_url

  useEffect(() => {
    if (!active) {
      setPausedByUser(false)
      if (videoRef.current) {
        try {
          videoRef.current.pause()
        } catch {
          /* ignore */
        }
      }
      return
    }
    const video = videoRef.current
    if (!video || !isVideo) return
    video.muted = muted
    if (pausedByUser) {
      try {
        video.pause()
      } catch {
        /* ignore */
      }
      return
    }
    const playPromise = video.play()
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (!video.muted) {
          video.muted = true
          video.play().catch(() => {})
        }
      })
    }
  }, [active, isVideo, muted, pausedByUser])

  useEffect(() => () => clearTimeout(flashTimer.current), [])

  const togglePlay = () => {
    if (!isVideo) return
    setPausedByUser((prev) => {
      const next = !prev
      setFlashIcon(next ? 'pause' : 'play')
      clearTimeout(flashTimer.current)
      flashTimer.current = setTimeout(() => setFlashIcon(null), 550)
      return next
    })
  }

  const triggerLike = () => {
    if (isGuest) {
      onGuestGate?.({ intent: 'like', username: item.username, hat: item.id, name: ownerName })
      return
    }
    onLike?.(item.id)
  }

  const triggerShare = () => {
    if (isGuest) {
      onGuestGate?.({ intent: 'share', username: item.username, hat: item.id, name: ownerName })
      return
    }
    onShare?.(item)
  }

  const triggerView = () => {
    onView?.(item.id)
  }

  const metaParts = item.is_entertainment
    ? ['Showcase']
    : [item.category, location].filter(Boolean)

  return (
    <section
      data-reel-id={item.id}
      aria-label={`Reel by ${ownerName}`}
      className="relative flex h-full w-full shrink-0 snap-start snap-always items-center justify-center overflow-hidden bg-[#0B0C0F]"
    >
      {/* Media stage */}
      <div
        className="relative flex h-full w-full items-center justify-center"
        onClick={isVideo ? togglePlay : undefined}
        role={isVideo ? 'button' : undefined}
        tabIndex={isVideo ? -1 : undefined}
        aria-label={isVideo ? (pausedByUser ? 'Play reel video' : 'Pause reel video') : undefined}
      >
        {mediaFailed ? (
          <div className="flex flex-col items-center gap-3 px-6 text-center text-white/60">
            <Clapperboard size={36} aria-hidden="true" />
            <p className="text-sm font-semibold">This media is currently unavailable.</p>
          </div>
        ) : isVideo ? (
          <video
            ref={videoRef}
            src={videoSrc}
            poster={videoPoster}
            playsInline
            loop
            muted={muted}
            preload={active ? 'auto' : 'metadata'}
            onError={() => setMediaFailed(true)}
            className="h-full w-full bg-black object-contain"
          />
        ) : isAudio ? (
          <div className="flex w-full max-w-md flex-col items-center gap-5 px-6 text-center">
            <div className="grid h-28 w-28 place-items-center overflow-hidden rounded-full border-2 border-white/20 bg-white/10 text-3xl font-black">
              {avatarUrl ? (
                <img src={cldImage(avatarUrl, { w: 224, h: 224 })} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
              ) : (
                String(ownerName || 'T').slice(0, 1).toUpperCase()
              )}
            </div>
            <p className="text-sm font-bold text-white/80">Audio talent showcase</p>
            <audio src={cldVideo(media.url) || media.url} controls preload="metadata" className="w-full" />
          </div>
        ) : imageSrc ? (
          <img
            src={imageSrc}
            alt={title || `${ownerName}'s talent showcase`}
            referrerPolicy="no-referrer"
            onError={() => setMediaFailed(true)}
            className="h-full w-full bg-[#0B0C0F] object-contain"
            loading={active ? 'eager' : 'lazy'}
          />
        ) : (
          <div className="flex flex-col items-center gap-3 px-6 text-center text-white/60">
            <Clapperboard size={36} aria-hidden="true" />
            <p className="text-sm font-semibold">No media attached to this showcase yet.</p>
          </div>
        )}

        {/* Transient play/pause feedback */}
        {flashIcon && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm">
              {flashIcon === 'pause' ? <Pause size={28} /> : <Play size={28} className="translate-x-0.5" />}
            </span>
          </div>
        )}

        {isVideo && pausedByUser && !flashIcon && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm">
              <Play size={28} className="translate-x-0.5" />
            </span>
          </div>
        )}
      </div>

      {/* Measured contrast scrims */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/75 via-black/30 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black/90 via-black/50 to-transparent"
      />

      {/* Bottom-left metadata & title */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-3 px-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))] pr-20 sm:px-6 sm:pb-7">
        <div className="pointer-events-auto min-w-0 max-w-[520px] space-y-2">
          <div className="flex items-center gap-2.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full border border-white/25 bg-[#0A13E6] text-sm font-black text-white">
              {avatarUrl ? (
                <img src={cldImage(avatarUrl, { w: 80, h: 80 })} alt="" className="h-full w-full object-cover" />
              ) : (
                String(ownerName || 'T').slice(0, 1).toUpperCase()
              )}
            </span>
            <div className="min-w-0">
              <p className="truncate text-[14px] font-black leading-tight text-white">
                {ownerName}
                {item.is_verified && (
                  <span className="ml-1 text-blue-300" title="Verified" aria-label="Verified">
                    ✓
                  </span>
                )}
              </p>
              <p className="truncate text-[11px] font-medium text-white/75">
                {handle ? `^${handle}` : ''}
                {metaParts.length > 0 ? `${handle ? ' · ' : ''}${metaParts.join(' · ')}` : ''}
              </p>
            </div>
          </div>

          {title && (
            <h2 className="line-clamp-2 text-[17px] font-black leading-snug tracking-tight text-white sm:text-[19px]">
              {title}
            </h2>
          )}

          {caption && (
            <p className="line-clamp-2 text-[13px] leading-snug text-white/85">{caption}</p>
          )}

          {item.top12_rank && (
            <p className="text-[11px] font-bold text-amber-300">
              #{item.top12_rank} · {item.work_pass_tier} Niche Card
            </p>
          )}
        </div>
      </div>

      {/* Right thumb-zone vertical action rail */}
      <div className="absolute bottom-[calc(20px+env(safe-area-inset-bottom,0px))] right-3 z-20 flex flex-col items-center gap-3 sm:bottom-7 sm:right-5">
        <button
          type="button"
          onClick={triggerLike}
          aria-pressed={Boolean(item.liked_by_me)}
          aria-label={item.liked_by_me ? 'Unlike reel' : 'Like reel'}
          className="flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 text-white active:scale-95"
        >
          <span className="grid h-11 w-11 place-items-center rounded-full bg-white/15 backdrop-blur-md transition hover:bg-white/25">
            <Heart
              size={22}
              className={item.liked_by_me ? 'fill-[#FF3B5C] text-[#FF3B5C]' : 'text-white'}
              aria-hidden="true"
            />
          </span>
          <span className="text-[11px] font-bold tabular-nums text-white/95">
            {formatEngagementCount(item.likes || 0)}
          </span>
        </button>

        <button
          type="button"
          onClick={triggerView}
          aria-label={item.is_entertainment ? 'View showcase details' : 'View Hat details and book'}
          className="flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 text-white active:scale-95"
        >
          <span className="grid h-11 w-11 place-items-center rounded-full bg-[#0A13E6] transition hover:bg-white hover:text-black">
            <Maximize2 size={19} aria-hidden="true" />
          </span>
          <span className="text-[10px] font-bold text-white/95">
            {item.is_entertainment ? 'Details' : 'Hat'}
          </span>
        </button>

        <button
          type="button"
          onClick={triggerShare}
          aria-label="Share reel"
          className="flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 text-white active:scale-95"
        >
          <span className="grid h-11 w-11 place-items-center rounded-full bg-white/15 backdrop-blur-md transition hover:bg-white/25">
            <Share2 size={20} aria-hidden="true" />
          </span>
          <span className="text-[10px] font-bold text-white/95">Share</span>
        </button>

        {isVideo && (
          <button
            type="button"
            onClick={() => onMutedChange?.(!muted)}
            aria-label={muted ? 'Unmute reels' : 'Mute reels'}
            aria-pressed={!muted}
            className="flex min-h-11 min-w-11 items-center justify-center text-white active:scale-95"
          >
            <span className="grid h-11 w-11 place-items-center rounded-full bg-white/15 backdrop-blur-md transition hover:bg-white/25">
              {muted ? <VolumeX size={19} aria-hidden="true" /> : <Volume2 size={19} aria-hidden="true" />}
            </span>
          </button>
        )}

        {onReport && !isGuest && (
          <button
            type="button"
            onClick={() => onReport(item)}
            aria-label="Report reel"
            title="Report reel"
            className="flex min-h-11 min-w-11 items-center justify-center text-white/80 active:scale-95"
          >
            <span className="grid h-10 w-10 place-items-center rounded-full bg-white/10 backdrop-blur-md transition hover:bg-red-500/80 hover:text-white">
              <Flag size={16} aria-hidden="true" />
            </span>
          </button>
        )}
      </div>
    </section>
  )
}

/**
 * Full-viewport opt-in vertical Talent Showcase Reels viewer.
 * Vertical scroll-snap is strictly scoped inside this overlay so the main
 * Showroom mixed feed remains smooth and continuous.
 */
export default function ShowroomReels({
  open,
  items = [],
  initialPostId = null,
  muted = false,
  onMutedChange,
  onClose,
  onLike,
  onShare,
  onView,
  onReport,
  onLoadMore,
  hasMore = false,
  loadingMore = false,
  isGuest = false,
  onGuestGate,
}) {
  const scrollerRef = useRef(null)
  const [filter, setFilter] = useState('all')
  const [activeIndex, setActiveIndex] = useState(0)

  const videoCount = useMemo(
    () => items.filter((item) => getPrimaryMedia(item)?.type === 'video').length,
    [items],
  )

  // Prioritize video talent showcases first, then image/audio showcases.
  const orderedReels = useMemo(() => {
    const videos = []
    const others = []
    for (const item of items) {
      if (!item) continue
      const media = getPrimaryMedia(item)
      if (!media?.url) continue
      if (media.type === 'video') videos.push(item)
      else others.push(item)
    }
    if (filter === 'videos' && videos.length > 0) return videos
    return [...videos, ...others]
  }, [items, filter])

  // Lock background scroll while Reels overlay is active.
  useEffect(() => {
    if (!open) return undefined
    const prevBodyOverflow = document.body.style.overflow
    const prevHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevBodyOverflow
      document.documentElement.style.overflow = prevHtmlOverflow
    }
  }, [open])

  // Jump straight to the selected showcase card when launched from the feed rail.
  useEffect(() => {
    if (!open) return
    const targetIdx = initialPostId ? orderedReels.findIndex((item) => item.id === initialPostId) : 0
    const nextIdx = targetIdx >= 0 ? targetIdx : 0
    setActiveIndex(nextIdx)
    const raf = requestAnimationFrame(() => {
      const container = scrollerRef.current
      if (!container) return
      container.scrollTo({ top: nextIdx * container.clientHeight, behavior: 'instant' })
    })
    return () => cancelAnimationFrame(raf)
  }, [open, initialPostId, filter]) // eslint-disable-line react-hooks/exhaustive-deps

  const stepReel = useCallback(
    (delta) => {
      const container = scrollerRef.current
      if (!container || orderedReels.length === 0) return
      const next = Math.max(0, Math.min(orderedReels.length - 1, activeIndex + delta))
      setActiveIndex(next)
      container.scrollTo({ top: next * container.clientHeight, behavior: 'smooth' })
    },
    [activeIndex, orderedReels.length],
  )

  const handleScroll = useCallback(() => {
    const container = scrollerRef.current
    if (!container || !container.clientHeight) return
    const idx = Math.round(container.scrollTop / container.clientHeight)
    const clamped = Math.max(0, Math.min(orderedReels.length - 1, idx))
    setActiveIndex((prev) => (prev === clamped ? prev : clamped))
    if (hasMore && !loadingMore && clamped >= orderedReels.length - 2) {
      onLoadMore?.()
    }
  }, [orderedReels.length, hasMore, loadingMore, onLoadMore])

  // Keyboard navigation: Escape to exit, Up/Down or j/k to step, m to mute.
  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event) => {
      const tag = event.target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose?.()
      } else if (event.key === 'ArrowDown' || event.key === 'j') {
        event.preventDefault()
        stepReel(1)
      } else if (event.key === 'ArrowUp' || event.key === 'k') {
        event.preventDefault()
        stepReel(-1)
      } else if (event.key.toLowerCase() === 'm') {
        event.preventDefault()
        onMutedChange?.(!muted)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, muted, onClose, onMutedChange, stepReel])

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Talent Showcase Reels"
      className="fixed inset-0 z-[55] flex h-[100dvh] w-full flex-col overflow-hidden bg-[#0B0C0F] text-white"
    >
      {/* Top overlay chrome */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-3 pt-[calc(10px+env(safe-area-inset-top,0px))] pb-2 sm:px-5">
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Exit Reels"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-black/50 text-white backdrop-blur-md transition hover:bg-black/75 active:scale-95"
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <div className="flex items-center gap-2 whitespace-nowrap">
            <Clapperboard size={17} aria-hidden="true" className="text-amber-300" />
            <h1 className="text-[15px] font-black tracking-tight sm:text-[16px]">Talent Reels</h1>
            {orderedReels.length > 0 && (
              <span className="text-[11px] font-semibold tabular-nums text-white/75">
                {activeIndex + 1} / {orderedReels.length}
              </span>
            )}
          </div>
        </div>

        {videoCount > 0 && videoCount < items.length && (
          <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-black/50 p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => setFilter('all')}
              aria-pressed={filter === 'all'}
              className={`min-h-8 whitespace-nowrap rounded-full px-3 text-[11px] font-bold transition ${
                filter === 'all' ? 'bg-white text-black' : 'text-white/80 hover:text-white'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilter('videos')}
              aria-pressed={filter === 'videos'}
              className={`min-h-8 whitespace-nowrap rounded-full px-3 text-[11px] font-bold transition ${
                filter === 'videos' ? 'bg-white text-black' : 'text-white/80 hover:text-white'
              }`}
            >
              Videos ({videoCount})
            </button>
          </div>
        )}
      </header>

      {/* Desktop prev/next controls */}
      {orderedReels.length > 1 && (
        <div className="pointer-events-none absolute right-5 top-1/2 z-30 hidden -translate-y-1/2 flex-col gap-2 md:flex">
          <button
            type="button"
            onClick={() => stepReel(-1)}
            disabled={activeIndex <= 0}
            aria-label="Previous reel"
            className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white backdrop-blur-md transition hover:bg-white/25 disabled:opacity-30"
          >
            <ChevronUp size={22} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => stepReel(1)}
            disabled={activeIndex >= orderedReels.length - 1}
            aria-label="Next reel"
            className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white backdrop-blur-md transition hover:bg-white/25 disabled:opacity-30"
          >
            <ChevronDown size={22} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Vertical scroll-snap reels stage */}
      {orderedReels.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Clapperboard size={38} className="text-white/40" aria-hidden="true" />
          <p className="text-[15px] font-bold text-white">No talent showcase reels yet</p>
          <p className="max-w-xs text-[13px] text-white/60">
            Add a photo or video to a Talent Hat or Showroom showcase to appear in Reels.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="mt-2 inline-flex min-h-11 items-center rounded-full bg-white px-5 text-[13px] font-bold text-black hover:bg-white/90"
          >
            Back to feed
          </button>
        </div>
      ) : (
        <div
          ref={scrollerRef}
          onScroll={handleScroll}
          className="flex h-full w-full flex-1 flex-col overflow-y-auto overscroll-y-contain snap-y snap-mandatory"
          style={{ scrollbarWidth: 'none' }}
        >
          {orderedReels.map((item, index) => (
            <ReelSlide
              key={item.id}
              item={item}
              active={index === activeIndex}
              muted={muted}
              onMutedChange={onMutedChange}
              onLike={onLike}
              onShare={onShare}
              onView={onView}
              onReport={onReport}
              isGuest={isGuest}
              onGuestGate={onGuestGate}
            />
          ))}
        </div>
      )}
    </div>
  )
}
