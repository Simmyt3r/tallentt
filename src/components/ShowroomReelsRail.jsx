import { useState } from 'react'
import { ArrowRight, Clapperboard, Play } from 'lucide-react'
import { craftHatPurpose } from '../../shared/hatPurpose.js'
import { cldImage, cldVideoPoster } from '../lib/cloudinary.js'

function pickMedia(item) {
  const list = Array.isArray(item?.media) ? item.media : []
  return list.find((m) => m?.type === 'video' && m?.url) || list.find((m) => m?.url) || null
}

function getCardTitle(item) {
  if (item.is_entertainment) return item.media?.[0]?.caption || item.hat_title || 'Showcase'
  return craftHatPurpose(item) || item.hat_title || item.hat_name || 'Talent showcase'
}

function ReelRailTile({ item, onOpenReel }) {
  const [failed, setFailed] = useState(false)
  const media = pickMedia(item)
  const isVideo = media?.type === 'video'
  const handle = String(item.username || '').replace(/^[@^]+/, '')
  const title = getCardTitle(item)
  const videoPoster = isVideo ? (media?.poster_url || cldVideoPoster(media.url, { w: 320, h: 426 })) : ''
  const imageSrc = !isVideo && media?.type === 'image' ? cldImage(media.url, { w: 320, h: 426 }) || media.url : ''

  return (
    <button
      type="button"
      onClick={() => onOpenReel?.(item.id)}
      aria-label={`Watch reel: ${title} by ${item.owner_full_name || handle}`}
      className="group relative aspect-[3/4] w-[132px] shrink-0 snap-start overflow-hidden rounded-xl bg-[#15171C] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6] sm:w-[148px]"
    >
      {failed ? (
        <div className="flex h-full w-full items-center justify-center bg-[#1A2138] text-white/60">
          <Clapperboard size={26} aria-hidden="true" />
        </div>
      ) : isVideo ? (
        videoPoster ? (
          <img
            src={videoPoster}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <video
            src={`${media.url}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        )
      ) : imageSrc ? (
        <img
          src={imageSrc}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[#1A2138] text-white/70">
          <Clapperboard size={26} aria-hidden="true" />
        </div>
      )}

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/90 via-black/45 to-transparent"
      />

      {isVideo && (
        <span
          aria-hidden="true"
          className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm"
        >
          <Play size={13} className="translate-x-[1px] fill-current" />
        </span>
      )}

      <div className="absolute inset-x-0 bottom-0 p-2.5">
        <p className="line-clamp-2 text-[12px] font-bold leading-snug text-white">{title}</p>
        {handle && <p className="mt-0.5 truncate text-[10px] font-medium text-white/75">^{handle}</p>}
      </div>
    </button>
  )
}

/**
 * Horizontal preview strip inside the mixed feed inviting users to opt in
 * to the full-screen vertical Talent Showcase Reels viewer.
 */
export default function ShowroomReelsRail({ items = [], onOpenReel }) {
  const showcaseItems = items.filter((item) => Boolean(pickMedia(item)?.url))
  if (showcaseItems.length === 0) return null

  const sorted = [...showcaseItems].sort((a, b) => {
    const aVideo = pickMedia(a)?.type === 'video' ? 0 : 1
    const bVideo = pickMedia(b)?.type === 'video' ? 0 : 1
    return aVideo - bVideo
  })

  const preview = sorted.slice(0, 10)

  return (
    <section
      aria-label="Talent Showcase Reels"
      className="-mx-4 sm:mx-0 overflow-hidden rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-black/15 bg-white py-3.5"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Clapperboard size={17} className="shrink-0 text-[#0A13E6]" aria-hidden="true" />
          <h2 className="truncate text-[14px] font-black tracking-tight text-black">Talent Reels</h2>
          <span className="hidden text-[11px] font-medium text-black/45 sm:inline">
            · Swipe vertical showcases
          </span>
        </div>
        <button
          type="button"
          onClick={() => onOpenReel?.(null)}
          className="inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-bold text-[#0A13E6] transition hover:bg-[#0A13E6]/10"
        >
          <span>Watch all</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>

      <div
        className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1"
        style={{ scrollbarWidth: 'none' }}
      >
        {preview.map((item) => (
          <ReelRailTile key={item.id} item={item} onOpenReel={onOpenReel} />
        ))}
      </div>
    </section>
  )
}
