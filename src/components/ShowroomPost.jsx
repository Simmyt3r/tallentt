import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Flag, Heart, Maximize2, Share2 } from 'lucide-react'
import { getPrimaryIdentity, identityFromHat } from '../lib/profile.js'
import { getHatAccent, getShowroomTemplate } from '../lib/hatPresentation.js'
import { craftHatPurpose } from '../../shared/hatPurpose.js'
import AvailabilityBadge from './AvailabilityBadge'
import ShowroomMedia from './ShowroomMedia'
import UserIdentity from './UserIdentity'
import RoleCardBadge from './RoleCardBadge'
import SponsoredHatSlot from './SponsoredHatSlot.jsx'
import ShowroomVideoAd from './ShowroomVideoAd.jsx'

// True when a clamped paragraph is actually cut off, so "More" only shows
// when there is something more to read. Re-measured on resize because the
// same caption clamps differently at different widths.
function useIsClamped(ref, text) {
  const [clamped, setClamped] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, text])
  return clamped
}

const actionBtn =
  'inline-flex items-center justify-center gap-1.5 h-11 min-w-[44px] px-2.5 sm:px-3 rounded-full text-[13px] font-semibold transition active:scale-95'

function ShowroomPost({
  hat,
  postKey,
  playing,
  videoAd,
  showSponsoredBanner = true,
  onVideoAdDismiss,
  onVideoAdStarted,
  muted,
  onMutedChange,
  onLike,
  onShowLikes,
  onShare,
  onReport,
  onView,
  observe,
}) {
  const rootRef = useRef(null)
  const captionRef = useRef(null)
  const media = hat.media?.[0]
  const caption = media?.caption || ''
  const isVideo = media?.type === 'video'
  const isAudio = media?.type === 'audio'
  const hasMedia = Boolean(media?.url)
  const [aspect, setAspect] = useState(null)
  const truncated = useIsClamped(captionRef, caption)
  const location = [hat.lga, hat.country].filter(Boolean).join(', ')
  const owner = identityFromHat(hat)
  const ownerName = getPrimaryIdentity(owner)
  const postTitle = hat.is_entertainment ? '' : craftHatPurpose(hat)
  const template = getShowroomTemplate(hat.showroom_template)
  const accent = getHatAccent(hat.bento_accent)
  const isDark = template === 'dark'
  const surface = isDark ? 'bg-[#182033] text-white'
    : template === 'bold' ? 'bg-[#FFF0DB]'
    : template === 'editorial' ? 'bg-[#F4F0FF]'
    : template === 'media-first' ? 'bg-[#F0F9FA]'
    : 'bg-white'

  useEffect(() => {
    setAspect(null)
  }, [media?.url])

  useEffect(() => {
    const el = rootRef.current
    return el ? observe(el) : undefined
  }, [observe])

  const stageStyle = !hasMedia || isAudio
    ? undefined
    : {
        aspectRatio: aspect || (isVideo ? '16 / 10' : '4 / 3'),
        minHeight: '220px',
        maxHeight: 'min(68vh, 520px)',
      }

  const stageClass = !hasMedia
    ? `relative w-full h-[180px] overflow-hidden ${isDark ? 'bg-[#0F1522]' : 'bg-[#F3EFE7]'}`
    : isAudio
      ? 'relative w-full h-[200px] sm:h-[220px] overflow-hidden bg-[#0b0b0b]'
      : `relative w-full overflow-hidden ${isDark ? 'bg-[#0F1522]' : 'bg-[#F3EFE7]'}`

  return (
    <article
      ref={rootRef}
      data-post-key={postKey}
      data-template={template}
      style={{ borderTop: accent === 'transparent' ? undefined : `4px solid ${accent}` }}
      aria-label={`Showroom post by ${ownerName}`}
      className={`sr-post -mx-4 sm:mx-0 flex flex-col overflow-hidden rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-black/15 shadow-none sm:shadow-sm ${surface}`}
    >
      <header className="flex items-start justify-between gap-2 px-4 pt-3 pb-2.5 min-w-0">
        <UserIdentity
          user={owner}
          className="min-w-0 flex-1"
          nameClassName={isDark ? 'font-bold text-[14px] leading-tight text-white' : 'font-bold text-[14px] leading-tight'}
          usernameClassName={isDark ? 'text-[11px] font-semibold text-white/65' : undefined}
          align="start"
          nameBadge={
            hat.is_verified ? (
              <span className="text-[#0A13E6] text-[12px] shrink-0" title="Verified" aria-label="Verified">
                ✓
              </span>
            ) : null
          }
        >
          {location && (
            <p className={`text-[11px] truncate min-w-0 hidden sm:block ${isDark ? 'text-white/60' : 'text-black/45'}`}>
              {location}
            </p>
          )}
          {Number(hat.associate_vouch_count) > 0 && (
            <p
              className={`text-[10px] font-bold ${isDark ? 'text-blue-300' : 'text-[#0A13E6]'}`}
              title="Voluntary endorsements by accepted Associates; not identity verification"
            >
              Vouched by {hat.associate_vouch_count} Associates
            </p>
          )}
        </UserIdentity>

        <div className="flex shrink-0 flex-col items-end gap-1">
          {hat.is_entertainment ? (
            <span className="rounded-full bg-black/80 px-2.5 py-1 text-[10px] font-bold text-white">
              Showcase · no booking
            </span>
          ) : (
            <>
              <RoleCardBadge role={hat.role} />
              <AvailabilityBadge available={hat.availability} />
            </>
          )}
        </div>
      </header>

      {postTitle && (
        <div className="px-4 pb-2.5 min-w-0">
          <h2
            data-testid="showroom-post-title"
            className={`text-[16px] sm:text-[18px] font-black leading-snug tracking-tight break-words ${
              isDark ? 'text-white' : 'text-black'
            } ${template === 'editorial' ? 'italic' : ''}`}
          >
            {postTitle}
          </h2>
          {hat.hat_name && hat.hat_name !== postTitle && (
            <p className={`mt-0.5 text-[12px] font-semibold truncate ${isDark ? 'text-white/65' : 'text-black/60'}`}>
              {hat.hat_name}{hat.category ? ` · ${hat.category}` : ''}
            </p>
          )}
        </div>
      )}

      <div className={stageClass} style={stageStyle}>
        {hat.top12_rank && (
          <span className="pointer-events-none absolute top-3 left-3 z-20 rounded-full border border-amber-400 bg-black/80 px-3 py-1 text-[11px] font-black text-amber-200">
            #{hat.top12_rank} · {hat.work_pass_tier} Niche Card
          </span>
        )}
        <ShowroomMedia
          media={media}
          alt={caption || postTitle || `${ownerName}'s Showroom ${isVideo ? 'video' : 'post'}`}
          playing={playing}
          muted={muted}
          isDark={isDark}
          onMutedChange={onMutedChange}
          onOpen={() => onView(hat.id)}
          onDimensions={({ w, h }) => {
            if (w > 0 && h > 0) setAspect(Math.min(1.9, Math.max(0.68, w / h)))
          }}
        />
        {videoAd && (
          <ShowroomVideoAd
            key={videoAd.id}
            ad={videoAd}
            onDismiss={onVideoAdDismiss}
            onStarted={onVideoAdStarted}
          />
        )}
        {isVideo && !videoAd && (
          <button
            type="button"
            onClick={() => onView(hat.id)}
            className="absolute right-3 top-3 z-20 flex items-start justify-end focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            aria-label={`View details for ${ownerName}'s video`}
          >
            <span className="inline-flex min-h-9 items-center rounded-full border border-white/25 bg-black/75 px-3 text-[11px] font-bold text-white backdrop-blur-sm">
              View details
            </span>
          </button>
        )}
      </div>

      <div
        className={`shrink-0 flex flex-wrap items-center gap-0.5 border-t px-2 sm:px-3 py-1 ${
          isDark ? 'border-white/10' : 'border-black/10'
        } ${surface}`}
      >
        <button
          type="button"
          onClick={() => onLike(hat.id)}
          aria-pressed={!!hat.liked_by_me}
          aria-label={`${hat.liked_by_me ? 'Unlike' : 'Like'}${hat.likes ? `, ${hat.likes} likes` : ''}`}
          className={`${actionBtn} ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/[0.06]'}`}
        >
          <Heart size={18} className={hat.liked_by_me ? 'fill-[#FF3B5C] text-[#FF3B5C]' : ''} aria-hidden="true" />
          <span>{hat.likes > 0 ? hat.likes : 'Like'}</span>
        </button>
        {onShowLikes && (
          <button
            type="button"
            onClick={() => onShowLikes(hat)}
            aria-label="See who liked your Showroom post"
            className={`${actionBtn} ${isDark ? 'text-blue-300 hover:bg-white/10' : 'text-[#0A13E6] hover:bg-[#0A13E6]/10'}`}
          >
            <span>Liked by</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => onShare(hat)}
          aria-label={`Share post by ${ownerName}`}
          className={`${actionBtn} ${isDark ? 'hover:bg-white/10' : 'hover:bg-black/[0.06]'}`}
        >
          <Share2 size={17} aria-hidden="true" />
          <span>Share</span>
        </button>
        <button
          type="button"
          onClick={() => onView(hat.id)}
          aria-label={`View post by ${ownerName}`}
          className={`${actionBtn} ml-auto bg-[#0A13E6] text-white hover:bg-black`}
        >
          <Maximize2 size={15} aria-hidden="true" />
          <span>View</span>
        </button>
        {onReport && (
          <button
            type="button"
            onClick={() => onReport(hat)}
            aria-label="Report Showroom post"
            title="Report post"
            className={`inline-flex h-11 w-10 items-center justify-center rounded-full ${
              isDark ? 'text-white/60 hover:text-red-300' : 'text-black/45 hover:text-red-700'
            }`}
          >
            <Flag size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {caption && (
        <div
          className={`border-t px-4 py-2.5 min-w-0 ${
            isDark ? 'border-white/10' : 'border-black/5'
          } ${surface}`}
        >
          <div className="flex items-end gap-1.5">
            <p
              ref={captionRef}
              className={`text-[13px] leading-snug line-clamp-2 break-words min-w-0 ${
                isDark ? 'text-white/90' : 'text-black/80'
              } ${template === 'editorial' ? 'italic' : ''} ${template === 'media-first' ? 'line-clamp-1' : ''}`}
            >
              {caption}
            </p>
            {truncated && (
              <button
                type="button"
                onClick={() => onView(hat.id)}
                aria-label={`Read the full caption by ${ownerName}`}
                className={`shrink-0 text-[13px] font-semibold leading-snug ${
                  isDark ? 'text-white/70 hover:text-white' : 'text-black/55 hover:text-black'
                }`}
              >
                More
              </button>
            )}
          </div>
        </div>
      )}

      {showSponsoredBanner && !hat.is_entertainment && hat.role === 'talent' && (
        <SponsoredHatSlot hatId={hat.id} ownerId={hat.user_id} compact />
      )}
    </article>
  )
}

export default memo(ShowroomPost)
