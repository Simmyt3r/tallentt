// Path: src/components/BentoCard.jsx
import { useEffect, useRef, useState } from 'react'
import { BookOpen, ImageOff, Send, Share2, SmilePlus } from 'lucide-react'
import { shareContent } from '../lib/shareContent.js'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary.js'
import { useAccountOrbit } from '../lib/useAccountOrbit.js'
import BentoCardDetailModal from './BentoCardDetailModal'
import UserIdentity from './UserIdentity'
import RoleCardBadge from './RoleCardBadge'
import WorkPassDrawer from './WorkPassDrawer.jsx'
import SponsoredHatSlot from './SponsoredHatSlot.jsx'
import { workPassTier, workPassAccent } from '../../shared/workPass.js'
import { HAT_REACTIONS, craftHatPurpose } from '../../shared/hatPurpose.js'
import { identityFromHat } from '../lib/profile.js'
import { getHatAccent, getShowroomTemplate } from '../lib/hatPresentation.js'
import {
  formatAvailabilityWindow,
  formatPrice,
  useLikeToggle,
} from './bentoCardShared'

// Bento offers the original standard card or a verified, owner-selected
// flier image. Both layouts keep identity, role and booking controls visible.
export default function BentoCard({
  hat,
  onBook,
  onApply,
  escrow,
  onHatChange,
  fullWidth = false,
  edgeToEdge = false,
  siblingHats = [],
  showFeedAction = false,
  showReactionStats = false,
}) {
  const [open, setOpen] = useState(false)
  const [passOpen, setPassOpen] = useState(false)
  const holdTimer = useRef(null)
  const statTimerRef = useRef(null)
  const pickerRef = useRef(null)
  const [shareMessage, setShareMessage] = useState('')
  const [showOtherHats, setShowOtherHats] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [popping, setPopping] = useState(false)
  const [transientStat, setTransientStat] = useState(null)
  const [mediaFailed, setMediaFailed] = useState(false)

  const isTalent = hat.role === 'talent'
  const layout = getShowroomTemplate(hat.showroom_template)
  const isDark = layout === 'dark'
  const theme = {
    minimal: 'bg-white',
    bold: 'bg-[#FFF0DB] ring-2 ring-[#DC4F36]/20',
    'media-first': 'bg-[#EAF8F8] border-[#007F95]/20',
    editorial: 'bg-[#F5F0FF] border-[#744AC9]/20',
    dark: 'bg-[#182033] text-white border-[#283A51]',
  }[layout]
  const owner = identityFromHat(hat)
  const { node: orbitNode, score: accountOrbitScore, resolved: orbitResolved } = useAccountOrbit(hat.username)
  const tier = workPassTier(Number(hat.hires || 0), Number(accountOrbitScore || 0))
  const engagementLabel = isTalent ? 'jobs' : 'hires'
  const location = hat.lga || ''
  const motto = hat.motto || ''
  const availabilityWindow = formatAvailabilityWindow(hat)
  const currency = hat.currency || 'NGN'
  const accentColor = getHatAccent(hat.bento_accent)
  const hasAccent = hat.bento_accent !== 'none' && accentColor !== 'transparent'
  const purposeTitle = craftHatPurpose(hat)

  const featuredMedia = (hat.media || []).find(
    (m) =>
      m.url &&
      ['legacy', 'passed'].includes(m.screening_status || 'legacy') &&
      ['image', 'video'].includes(m.type),
  )
  const flyer =
    hat.bento_mode === 'flyer'
      ? (hat.media || []).find(
          (m) =>
            m.type === 'image' &&
            m.public_id === hat.flyer_public_id &&
            ['legacy', 'passed'].includes(m.screening_status || 'legacy'),
        )
      : null
  const activeMedia = flyer || featuredMedia || null
  const hasMedia = Boolean(activeMedia)
  useEffect(() => { setMediaFailed(false) }, [activeMedia?.url])
  const mediaDividerColor = hasAccent
    ? accentColor
    : (isDark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)')

  const { liked, reaction, count: likeCount, reactionCounts, liking, toggle: toggleLike } = useLikeToggle({
    id: hat.id,
    liked: hat.liked_by_me,
    reaction: hat.my_reaction,
    count: hat.likes,
    reactionCounts: hat.reaction_counts,
    onHatChange,
  })

  useEffect(() => {
    return () => {
      if (statTimerRef.current) clearTimeout(statTimerRef.current)
      clearTimeout(holdTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!pickerOpen) return undefined
    function handleOutside(event) {
      if (pickerRef.current && !pickerRef.current.contains(event.target)) {
        setPickerOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [pickerOpen])

  const activeReactionMeta = liked
    ? (HAT_REACTIONS.find((r) => r.key === (reaction || 'like')) || HAT_REACTIONS[0])
    : null

  async function handleReactionClick(chosenKey = undefined) {
    if (liking) return
    const target = chosenKey || (liked ? (reaction || 'like') : 'like')
    const willActivate = !liked || (chosenKey && chosenKey !== reaction)
    const predictedCount = !liked
      ? (likeCount || 0) + 1
      : (chosenKey && chosenKey !== reaction)
        ? (likeCount || 0)
        : Math.max(0, (likeCount || 0) - 1)
    setPickerOpen(false)
    const res = await toggleLike(target)
    if (res === null) return
    const meta = HAT_REACTIONS.find((r) => r.key === target) || HAT_REACTIONS[0]
    setPopping(false)
    requestAnimationFrame(() => setPopping(true))
    if (statTimerRef.current) clearTimeout(statTimerRef.current)
    setTransientStat({
      id: Date.now(),
      emoji: res ? meta.emoji : '↺',
      text: res
        ? `${meta.label} · ${predictedCount} ${predictedCount === 1 ? 'reaction' : 'reactions'}`
        : `Removed · ${predictedCount} ${predictedCount === 1 ? 'reaction' : 'reactions'}`,
      active: Boolean(res || willActivate),
    })
    statTimerRef.current = setTimeout(() => setTransientStat(null), 1900)
  }

  const privateTotal = typeof reactionCounts?.total === 'number'
    ? reactionCounts.total
    : (likeCount || 0)
  const privateBreakdown = HAT_REACTIONS
    .map((item) => ({
      ...item,
      n: Number(reactionCounts?.[item.key] ?? (item.key === 'like' && !reactionCounts ? (likeCount || 0) : 0)),
    }))
    .filter((item) => item.n > 0)

  const articleFrameClass = edgeToEdge
    ? '-mx-4 sm:mx-0 sm:w-full rounded-none sm:rounded-[12px] border-y-[1.5px] border-x-0 sm:border-[1.5px] border-black/25 px-4 py-3.5 sm:p-4 shadow-none sm:shadow-[0_6px_20px_rgba(0,0,0,0.04)]'
    : `w-full rounded-[12px] border-[1.5px] border-black/25 p-4 shadow-[0_8px_24px_rgba(0,0,0,0.04)] ${fullWidth ? '' : 'max-w-[300px]'}`

  return (
    <>
      <article
        ref={orbitNode}
        id={`bento-hat-${hat.id}`}
        style={{
          borderTopColor: hasAccent ? accentColor : undefined,
          borderTopWidth: hasAccent ? 4 : undefined,
        }}
        className={`bento-layout bento-layout--${layout} isolate min-w-0 relative flex flex-col ${theme} ${articleFrameClass}`}
      >
        <RoleCardBadge role={hat.role} className="absolute top-3 right-3 z-10" />
        {layout !== 'minimal' && (
          <span
            className={`mb-2 w-fit rounded-full px-2 py-1 text-[9px] font-black uppercase tracking-wide ${
              isDark ? 'bg-white/15 text-white' : 'bg-black/5 text-black/60'
            }`}
          >
            {layout.replace('-', ' ')}
          </span>
        )}

        {/* Identity box: Real name, username, Niche Card, and Tagline together */}
        <div
          className="rounded-[10px] border border-black/15 bg-white/95 p-2.5 text-black"
          style={{ borderTop: '3px solid ' + workPassAccent(tier) }}
        >
          <button
            type="button"
            aria-label={'Open ' + (hat.username || 'owner') + ' Niche Card'}
            onPointerDown={() => {
              holdTimer.current = setTimeout(() => setPassOpen(true), 550)
            }}
            onPointerUp={() => clearTimeout(holdTimer.current)}
            onPointerCancel={() => clearTimeout(holdTimer.current)}
            onPointerLeave={() => clearTimeout(holdTimer.current)}
            onClick={() => setPassOpen(true)}
            className="mb-1 rounded-full px-2 py-1 text-[10px] font-black"
            style={{ color: workPassAccent(tier) }}
          >
            {tier} Niche Card · View album
          </button>
          <UserIdentity
            user={owner}
            className="pr-14"
            align="start"
            gap="gap-3"
            nameClassName="font-bold text-[14.5px] leading-tight text-black"
            usernameClassName="text-[#0A13E6] font-extrabold text-[13px] leading-tight"
            avatarBadge={
              hat.owner_online ? (
                <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-green-500 border-2 border-white rounded-full" />
              ) : null
            }
          >
            <div className="flex items-center gap-1.5 mt-1 flex-wrap text-black">
              {location && (
                <span className="bg-[#FFEBE0] text-[10px] font-bold px-2 py-1 rounded-full text-black">{location}</span>
              )}
              <span className="bg-black text-white text-[10px] font-bold px-2.5 py-1 rounded-full">
                {hat.hires || 0} {engagementLabel}
              </span>
              {Number(hat.associate_vouch_count) > 0 && (
                <span
                  className="rounded-full border border-black/15 bg-white px-2 py-1 text-[10px] font-bold text-black/65"
                  title="Voluntary Associate vouches, not verified work history"
                >
                  Vouched by {hat.associate_vouch_count} Associates
                </span>
              )}
              <span
                className="rounded-full border border-[#0A13E6]/20 bg-[#E9EAFF] px-2 py-1 text-[10px] font-bold text-[#0A13E6]"
                title="Account-level activity Orbit score. Open the card for its underlying performance evidence."
              >
                Orbit {accountOrbitScore === null ? (orbitResolved ? '—' : '…') : Math.max(0, Math.round(accountOrbitScore))}
              </span>
            </div>
          </UserIdentity>
          {motto && (
            <p
              data-testid="bento-identity-tagline"
              className="mt-2 border-t border-black/10 pt-2 text-[12px] italic leading-snug text-black/75 break-words"
            >
              &ldquo;{motto}&rdquo;
            </p>
          )}
        </div>

        {/* Single rectangular outline enclosing media attachment (when present) and Hat details */}
        <div
          data-testid="bento-unified-frame"
          className="mt-3 overflow-hidden rounded-[6px] border-[1.5px] border-black/25"
          style={isDark ? { borderColor: 'rgba(255,255,255,0.28)' } : undefined}
        >
          {hasMedia && (
            <>
              <div
                aria-hidden="true"
                data-bento-accent-separator="top"
                className="h-[3px] w-full"
                style={{ backgroundColor: mediaDividerColor }}
              />
              <figure className={`m-0 overflow-hidden ${isDark ? 'bg-[#0F1522]' : 'bg-[#F3EFE7]'}`}>
                {mediaFailed ? (
                  <div className={`flex aspect-[16/9] w-full flex-col items-center justify-center gap-1.5 text-[12px] font-medium ${isDark ? 'text-white/50' : 'text-black/45'}`}>
                    <ImageOff size={22} aria-hidden="true" />
                    <span>Media unavailable</span>
                  </div>
                ) : activeMedia.type === 'video' ? (
                  <video
                    src={cldVideo(activeMedia.url, { w: 960 }) || activeMedia.url}
                    poster={activeMedia.poster_url || cldVideoPoster(activeMedia.url, { w: 960, crop: 'limit' }) || undefined}
                    controls
                    playsInline
                    preload="metadata"
                    onError={() => setMediaFailed(true)}
                    className="aspect-[16/9] w-full bg-black object-contain"
                  />
                ) : (
                  <img
                    src={flyer
                      ? cldImage(activeMedia.url, { w: 960, crop: 'limit' }) || activeMedia.url
                      : cldImage(activeMedia.url, { w: 960, h: 540, crop: 'fill' }) || activeMedia.url}
                    alt={activeMedia.caption || `${hat.hat_name || hat.hat_title} media`}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() => setMediaFailed(true)}
                    className={
                      flyer
                        ? 'max-h-[340px] w-full object-contain'
                        : 'aspect-[16/9] w-full object-cover'
                    }
                  />
                )}
              </figure>
              <div
                aria-hidden="true"
                data-bento-accent-separator="bottom"
                className="h-[3px] w-full"
                style={{ backgroundColor: mediaDividerColor }}
              />
            </>
          )}

          <div className="p-3">
            {/* Crafted short title / purpose: bigger & bolder, before Hat name */}
            <h2
              data-testid="bento-purpose-title"
              className={`text-[17px] sm:text-[18px] font-black leading-snug tracking-tight break-words ${
                isDark ? 'text-white' : 'text-black'
              }`}
            >
              {purposeTitle}
            </h2>

            <div className="mt-1 text-[12px] leading-snug">
              <span className="font-bold text-black/70">Hats:</span>{' '}
              <span className="font-semibold text-black break-words">{hat.hat_name || hat.hat_title}</span>
              {siblingHats.length > 0 && (
                <button
                  type="button"
                  aria-expanded={showOtherHats}
                  aria-controls={`other-hats-${hat.id}`}
                  onClick={() => setShowOtherHats((value) => !value)}
                  className="ml-2 min-h-9 rounded-full px-2 text-[11px] font-bold text-[#0A13E6] underline underline-offset-2"
                >
                  {showOtherHats ? 'Less' : `+${siblingHats.length} More`}
                </button>
              )}
            </div>

            {showOtherHats && siblingHats.length > 0 && (
              <div
                id={`other-hats-${hat.id}`}
                className="mt-2 rounded-lg border border-black/10 bg-white/95 p-2 text-black"
              >
                <p className="px-2 pb-1 text-[10px] font-bold text-black/50">Other independently bookable Hats</p>
                {siblingHats.map((other) => (
                  <button
                    key={other.id}
                    type="button"
                    onClick={() =>
                      document.getElementById(`bento-hat-${other.id}`)?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'center',
                      })
                    }
                    className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2 text-left hover:bg-blue-50"
                  >
                    <span className="min-w-0 break-words text-[11px] font-semibold text-black">
                      {other.hat_name || other.hat_title}
                    </span>
                    <span className="shrink-0 text-[10px] font-bold text-[#0A13E6]">View card</span>
                  </button>
                ))}
              </div>
            )}

            <div
              className="mt-2.5 space-y-1.5 pt-2.5"
              style={{
                borderTop: hasMedia
                  ? `2px solid ${mediaDividerColor}`
                  : `1px solid ${isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)'}`,
              }}
            >
              {(hat.rate != null || hat.price_min != null) && (
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-[12px] leading-snug">
                  <span className="shrink-0 font-bold text-black/70">{isTalent ? 'Rate:' : 'Budget:'}</span>
                  <span
                    className="min-w-0 break-words font-bold"
                    style={{ color: !hasAccent || isDark ? 'inherit' : accentColor }}
                  >
                    {formatPrice(hat, currency)}
                  </span>
                </div>
              )}

              {(hat.hat_type || (hat.hiring_duration && hat.hat_type !== 'One-Off')) && (
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-[12px] leading-snug">
                  <span className="shrink-0 font-bold text-black/70">Job type:</span>
                  <span className="min-w-0 font-medium text-black/80 break-words">{hat.hat_type}</span>
                </div>
              )}

              {location && (
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12px] leading-snug">
                  <span className="shrink-0 font-bold text-black/70">Hat Location:</span>
                  <span className="min-w-0 break-words font-medium text-black/80">{location}</span>
                </div>
              )}

              {availabilityWindow && (
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12px] leading-snug">
                  <span className="shrink-0 font-bold text-black/70">Time:</span>
                  <span className="min-w-0 break-words font-medium text-black/80">{availabilityWindow}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Private reaction statistics — shown ONLY on the owner's card under My Hats */}
        {showReactionStats && (
          <div
            data-testid="private-reaction-stats"
            aria-label="Private reaction statistics"
            className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[11px] ${
              isDark ? 'border-white/20 bg-white/10 text-white/90' : 'border-black/15 bg-[#F7F3EB]/70 text-black/80'
            }`}
          >
            <span className="font-bold tabular-nums">
              {privateTotal} {privateTotal === 1 ? 'reaction' : 'reactions'} (private)
            </span>
            {privateBreakdown.length > 0 && (
              <span className="flex flex-wrap items-center gap-2 font-semibold tabular-nums">
                {privateBreakdown.map((item) => (
                  <span key={item.key}>
                    {item.emoji} {item.n}
                  </span>
                ))}
              </span>
            )}
          </div>
        )}

        <div className="mt-auto pt-3 flex flex-wrap items-center justify-between gap-2">
          <div ref={pickerRef} className="relative flex items-center gap-1">
            {transientStat && (
              <div
                key={transientStat.id}
                role="status"
                aria-live="polite"
                data-testid="transient-reaction-stat"
                className="animate-reaction-stat pointer-events-none absolute -top-9 left-0 z-20 whitespace-nowrap rounded-full border border-black/15 bg-black px-2.5 py-1 text-[11px] font-bold text-white shadow-md"
              >
                {transientStat.emoji} {transientStat.text}
              </div>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                handleReactionClick()
              }}
              onAnimationEnd={() => setPopping(false)}
              disabled={liking}
              aria-pressed={liked}
              aria-label={liked ? 'Unlike' : 'Like'}
              style={
                activeReactionMeta
                  ? {
                      color: activeReactionMeta.activeColor,
                      backgroundColor: activeReactionMeta.activeBg,
                      borderColor: activeReactionMeta.activeColor,
                    }
                  : undefined
              }
              className={`${popping ? 'animate-reaction-pop ' : ''}inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-[12px] font-bold transition-colors disabled:opacity-50 ${
                activeReactionMeta
                  ? ''
                  : isDark
                    ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                    : 'border-black/15 bg-white text-black/75 hover:border-black/40 hover:text-black'
              }`}
            >
              <span aria-hidden="true" className="text-[14px]">
                {activeReactionMeta ? activeReactionMeta.emoji : '👍'}
              </span>
              <span>{activeReactionMeta ? activeReactionMeta.label : 'Like'}</span>
            </button>
            <button
              type="button"
              disabled={liking}
              aria-expanded={pickerOpen}
              aria-label="Love or emoji reactions"
              title="Love or emoji reactions"
              onClick={(e) => {
                e.stopPropagation()
                setPickerOpen((v) => !v)
              }}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-full border text-[13px] transition-colors disabled:opacity-50 ${
                isDark
                  ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                  : 'border-black/15 bg-white text-black/70 hover:border-black/40 hover:text-black'
              }`}
            >
              <SmilePlus size={16} aria-hidden="true" />
            </button>

            {pickerOpen && (
              <div
                role="group"
                aria-label="Choose a reaction"
                className="absolute bottom-12 left-0 z-30 flex items-center gap-1 rounded-full border border-black/15 bg-white p-1 shadow-lg"
                onClick={(e) => e.stopPropagation()}
              >
                {HAT_REACTIONS.map((item) => {
                  const isChosen = liked && (reaction || 'like') === item.key
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-label={isChosen ? `Remove ${item.label}` : item.label}
                      aria-pressed={isChosen}
                      onClick={() => handleReactionClick(item.key)}
                      style={
                        isChosen
                          ? { backgroundColor: item.activeBg, borderColor: item.activeColor }
                          : undefined
                      }
                      className={`grid h-9 w-9 place-items-center rounded-full border text-[16px] transition-transform hover:scale-110 ${
                        isChosen ? '' : 'border-transparent hover:bg-black/5'
                      }`}
                    >
                      {item.emoji}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            aria-label={`Share Hat ${hat.hat_name || hat.hat_title}`}
            onClick={async (event) => {
              event.stopPropagation()
              try {
                const result = await shareContent(
                  `/hat/${encodeURIComponent(hat.id)}`,
                  hat.hat_name || hat.hat_title,
                )
                if (result === 'copied') setShareMessage('Link copied')
              } catch {
                setShareMessage('Unable to share this Hat.')
              }
            }}
            className={`inline-flex min-h-10 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold ${
              isDark ? 'text-[#AABFFF]' : 'text-[#0A13E6]'
            }`}
          >
            <Share2 size={15} /> Share
          </button>

          {showFeedAction && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={(e) => {
                e.stopPropagation()
                setOpen(true)
              }}
              className={`min-h-[44px] px-4 rounded-full inline-flex items-center justify-center gap-2 text-[12px] font-semibold text-white border border-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6] transition-colors ${
                isTalent ? 'bg-[#0A13E6] hover:bg-black' : 'bg-black hover:bg-[#0A13E6]'
              }`}
            >
              {isTalent ? <BookOpen size={15} aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
              {isTalent ? 'View/Book' : 'View/Apply'}
            </button>
          )}
        </div>

        {isTalent && <SponsoredHatSlot hatId={hat.id} ownerId={hat.user_id} />}
        {shareMessage && (
          <p role="status" className="mt-1 text-[11px] text-[#0A13E6]">
            {shareMessage}
          </p>
        )}
      </article>

      {passOpen && hat.username && (
        <WorkPassDrawer username={hat.username} onClose={() => setPassOpen(false)} />
      )}
      {open && (
        <BentoCardDetailModal
          hat={hat}
          escrow={escrow}
          onClose={() => setOpen(false)}
          onBook={onBook}
          onApply={onApply}
          onHatChange={onHatChange}
        />
      )}
    </>
  )
}
