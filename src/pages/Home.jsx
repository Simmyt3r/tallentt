import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Play, RefreshCw, X } from 'lucide-react'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import HomeMediaViewer from '../components/HomeMediaViewer.jsx'
import HomeVideoCover from '../components/HomeVideoCover.jsx'
import SubscriberNichesModal from '../components/SubscriberNichesModal.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { api, businessApi } from '../lib/api.js'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary.js'
import { HOME_VIDEO_PREVIEW_SECONDS } from '../../shared/homePost.js'
import { HOME_SUBSCRIBER_FILTERS } from '../../shared/homeSubscriber.js'
import { ENGAGEMENT_TYPES } from '../../shared/engagementTypes.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// Preserve loaded Home Cards, active subscriber-type filter, search, and scroll
// position when returning from a media viewer or subscriber profile.
let homeSnapshot = null

function trackNicheSignal(card, eventType) {
  const nicheId = card?.trending_niche?.id
  if (!nicheId || !UUID_RE.test(String(nicheId))) return
  api.trackNicheEvent({ niche_id: nicheId, event_type: eventType }).catch(() => {})
}

function initialsFor(name) {
  const parts = String(name || 'S').trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return (parts[0] || 'S').slice(0, 2).toUpperCase()
}

function HomeCard({
  card,
  videoActive = true,
  onOpenMedia,
  onOpenNiches,
  onBeforeNavigate,
}) {
  const navigate = useNavigate()
  const [imgFailed, setImgFailed] = useState(false)
  const username = String(card.username || '').replace(/^[@^]+/, '')
  const displayName = card.display_name || username || 'Subscriber'
  const profilePath = card.profile_path || (username ? `/profile/${encodeURIComponent(username)}` : '/home')
  const media = card.media
  const hasMedia = Boolean(media?.url)
  const isVideo = hasMedia && media.type === 'video'

  const mediaUrl = hasMedia ? media.url : ''
  const thumbSrc = hasMedia
    ? isVideo
      ? media.poster_url || cldVideoPoster(mediaUrl, { w: 560, h: 560 })
      : cldImage(mediaUrl, { w: 560, h: 560, crop: 'fill' }) || mediaUrl
    : ''
  const previewVideoSrc = isVideo ? cldVideo(mediaUrl) || mediaUrl : ''

  useEffect(() => {
    setImgFailed(false)
  }, [thumbSrc, mediaUrl])

  const handleSurfaceClick = () => {
    if (hasMedia && !imgFailed) {
      onOpenMedia(card)
      return
    }
    trackNicheSignal(card, 'profile_visit')
    onBeforeNavigate()
    navigate(profilePath)
  }

  const handleProfileClick = () => {
    trackNicheSignal(card, 'profile_visit')
    onBeforeNavigate()
  }

  const isTalent = card.identity === 'talent'
  const isClient = card.identity === 'client'
  const isGuest = card.identity === 'guest'
  const trendingTitle = isTalent ? card.trending_niche?.display_title || '' : ''
  const trendingEngagement = isTalent
    ? card.trending_engagement_type || card.trending_niche?.engagement_type || ''
    : ''
  const additionalCount = isTalent ? Math.max(0, Number(card.additional_niches_count || 0)) : 0

  return (
    <article
      data-card-id={card.card_id}
      data-home-card="true"
      data-identity={card.identity}
      className="group flex flex-col"
    >
      {/* Square visual frame — strictly subscriber-selected profile/cover media */}
      <div className="relative aspect-square overflow-hidden rounded-xl border border-black/10 bg-[#14192A]">
        <button
          type="button"
          onClick={handleSurfaceClick}
          aria-label={
            isVideo
              ? `Play Home Card video from ${displayName}`
              : hasMedia && !imgFailed
                ? `View ${displayName}'s Home Card picture`
                : `Open ${displayName}'s profile`
          }
          className="block h-full w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0A13E6]"
        >
          {hasMedia && !imgFailed ? (
            <>
              {isVideo ? (
                <HomeVideoCover
                  src={previewVideoSrc}
                  poster={thumbSrc || undefined}
                  alt={displayName}
                  previewSeconds={HOME_VIDEO_PREVIEW_SECONDS}
                  active={videoActive}
                  className="h-full w-full object-cover"
                />
              ) : (
                <img
                  src={thumbSrc}
                  alt={displayName}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
              )}

              {isVideo && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm"
                >
                  <Play size={14} fill="currentColor" className="translate-x-[1px]" />
                </span>
              )}
            </>
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#0A13E6] via-[#172185] to-[#0B1028] text-white">
              <span className="text-[28px] font-black tracking-tight text-white/90 sm:text-[32px]">
                {initialsFor(displayName)}
              </span>
            </div>
          )}
        </button>
      </div>

      {/* Metadata strictly BELOW the Home Card — unboxed, zero pills */}
      <div className="mt-2 min-w-0 space-y-0.5 px-0.5">
        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0 min-w-0">
          <Link
            to={profilePath}
            onClick={handleProfileClick}
            className="truncate text-[13px] font-bold leading-snug text-black hover:text-[#0A13E6] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
          >
            {displayName}
          </Link>
          {username && (
            <Link
              to={profilePath}
              onClick={handleProfileClick}
              className="truncate text-[11px] italic leading-snug text-black/55 hover:text-[#0A13E6] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
            >
              ^{username}
            </Link>
          )}
        </div>

        {isTalent && (trendingTitle || additionalCount > 0) && (
          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0 min-w-0 text-[12px] leading-snug text-black/75">
            {trendingTitle && (
              <span className="font-medium text-[#0A13E6]">{trendingTitle}</span>
            )}
            {additionalCount > 0 && (
              <button
                type="button"
                onClick={() => onOpenNiches(card)}
                className="shrink-0 whitespace-nowrap font-semibold text-black/70 hover:text-[#0A13E6] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
              >
                +{additionalCount} More
              </button>
            )}
          </div>
        )}

        {isTalent && trendingEngagement && (
          <p className="truncate text-[11px] leading-snug text-black/55">
            {trendingEngagement}
          </p>
        )}

        {isClient && (
          <p className="text-[12px] font-medium leading-snug text-black/60">
            Client
          </p>
        )}

        {isGuest && (
          <p className="text-[12px] font-medium leading-snug text-black/55">
            Guest
          </p>
        )}
      </div>
    </article>
  )
}

export default function Home() {
  const { user } = useAuth()
  const [restored] = useState(() => {
    const saved = homeSnapshot
    const sameUser = (saved?.userId || null) === (user?.id || null)
    return sameUser && saved ? saved : null
  })

  const [identity, setIdentity] = useState(() => restored?.identity || 'all')
  const [engagement, setEngagement] = useState(() => restored?.engagement || '')
  const [search, setSearch] = useState(() => restored?.search || '')
  const [serverSearch, setServerSearch] = useState(() => restored?.serverSearch || '')
  const [homeCards, setHomeCards] = useState(() => restored?.homeCards || [])
  const [nextCursor, setNextCursor] = useState(() => restored?.nextCursor || null)
  const [loading, setLoading] = useState(() => !restored)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [viewerCard, setViewerCard] = useState(null)
  const [nichesModalCard, setNichesModalCard] = useState(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [sponsoredPlacements, setSponsoredPlacements] = useState([])
  const impressedRef = useRef(new Set())

  const loadMoreRef = useRef(null)
  const mountedRef = useRef(true)
  const requestIdRef = useRef(0)
  const skipInitialFetchRef = useRef(Boolean(restored))
  const snapshotStateRef = useRef({})
  snapshotStateRef.current = {
    userId: user?.id || null,
    homeCards,
    nextCursor,
    identity,
    engagement,
    search,
    serverSearch,
  }

  const saveSnapshot = useCallback(() => {
    homeSnapshot = {
      ...snapshotStateRef.current,
      scrollY: window.scrollY,
    }
  }, [])

  // Restore scroll position seamlessly when returning from a profile or viewer.
  useLayoutEffect(() => {
    if (!restored) return undefined
    const raf = requestAnimationFrame(() => {
      window.scrollTo({ top: restored.scrollY || 0, behavior: 'instant' })
    })
    return () => cancelAnimationFrame(raf)
  }, [restored])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      saveSnapshot()
    }
  }, [saveSnapshot])

  // Load approved, active Sponsored placements separately from subscriber Home Cards.
  useEffect(() => {
    let active = true
    businessApi
      .getSponsoredPlacements('home', 4)
      .then((res) => {
        if (!active) return
        const items = Array.isArray(res?.placements) ? res.placements : []
        setSponsoredPlacements(items)
        items.forEach((item) => {
          if (item?.id && !impressedRef.current.has(item.id)) {
            impressedRef.current.add(item.id)
            businessApi.recordSponsoredEvent(item.id, 'impression').catch(() => {})
          }
        })
      })
      .catch(() => {})
    return () => { active = false }
  }, [reloadTick])

  // Refresh Home Cards whenever updated via the centralized bottom-nav Create gateway.
  useEffect(() => {
    const onHomeCardsUpdated = () => {
      homeSnapshot = null
      setReloadTick((t) => t + 1)
    }
    window.addEventListener('chombutar:home-cards-updated', onHomeCardsUpdated)
    return () => window.removeEventListener('chombutar:home-cards-updated', onHomeCardsUpdated)
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => setServerSearch(search.trim()), 280)
    return () => clearTimeout(timer)
  }, [search])

  // Fetch initial page whenever subscriber-type filter or search changes (race-safe).
  useEffect(() => {
    if (skipInitialFetchRef.current) {
      skipInitialFetchRef.current = false
      return undefined
    }
    const reqId = ++requestIdRef.current
    setLoading(true)
    setLoadingMore(false)
    setError('')
    api
      .getHomeCards({ identity, engagement, search: serverSearch, limit: 24 })
      .then((data) => {
        if (reqId !== requestIdRef.current || !mountedRef.current) return
        const rawCards = Array.isArray(data?.homeCards)
          ? data.homeCards
          : Array.isArray(data?.cards)
            ? data.cards
            : []
        const seen = new Set()
        const deduped = rawCards.filter((card) => {
          if (!card?.card_id || seen.has(card.card_id)) return false
          seen.add(card.card_id)
          return true
        })
        setHomeCards(deduped)
        setNextCursor(data?.nextCursor || null)
        homeSnapshot = {
          userId: user?.id || null,
          homeCards: deduped,
          nextCursor: data?.nextCursor || null,
          identity,
          engagement,
          search,
          serverSearch,
          scrollY: 0,
        }
      })
      .catch((err) => {
        if (reqId === requestIdRef.current && mountedRef.current) {
          setError(err?.message || 'Could not load Home Cards.')
        }
      })
      .finally(() => {
        if (reqId === requestIdRef.current && mountedRef.current) setLoading(false)
      })
    return undefined
  }, [identity, engagement, serverSearch, reloadTick, user?.id])

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading || loadingMore) return
    const reqId = requestIdRef.current
    const activeIdentity = identity
    const activeEngagement = engagement
    const activeSearch = serverSearch
    setLoadingMore(true)
    try {
      const data = await api.getHomeCards({
        identity: activeIdentity,
        engagement: activeEngagement,
        search: activeSearch,
        cursor: nextCursor,
        limit: 24,
      })
      if (!mountedRef.current || reqId !== requestIdRef.current) return
      const incoming = Array.isArray(data?.homeCards)
        ? data.homeCards
        : Array.isArray(data?.cards)
          ? data.cards
          : []
      setHomeCards((prev) => {
        const seen = new Set(prev.map((c) => c.card_id))
        const appended = incoming.filter((c) => c?.card_id && !seen.has(c.card_id))
        return appended.length ? [...prev, ...appended] : prev
      })
      setNextCursor(data?.nextCursor || null)
    } catch (err) {
      if (mountedRef.current && reqId === requestIdRef.current) {
        setError(err?.message || 'Could not load more Home Cards.')
      }
    } finally {
      if (mountedRef.current && reqId === requestIdRef.current) setLoadingMore(false)
    }
  }, [nextCursor, loading, loadingMore, identity, engagement, serverSearch])

  // Continuous infinite scrolling on window.
  useEffect(() => {
    if (loading || loadingMore || !nextCursor) return undefined
    const node = loadMoreRef.current
    if (!node) return undefined

    const checkNearBottom = () => {
      const rect = node.getBoundingClientRect()
      if (rect.top <= window.innerHeight + 650) loadMore()
    }

    let observer
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) checkNearBottom()
        },
        { rootMargin: '650px 0px' },
      )
      observer.observe(node)
    }
    window.addEventListener('scroll', checkNearBottom, { passive: true })
    return () => {
      observer?.disconnect()
      window.removeEventListener('scroll', checkNearBottom)
    }
  }, [loading, loadingMore, nextCursor, homeCards.length, loadMore])

  const selectIdentity = (next) => {
    if (next === identity) return
    setIdentity(next)
    setNextCursor(null)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  const selectEngagement = (next) => {
    const value = next === engagement ? '' : next
    setEngagement(value)
    setNextCursor(null)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  const handleOpenMedia = (selected) => {
    saveSnapshot()
    trackNicheSignal(selected, 'view')
    setViewerCard({
      ...selected,
      kind: 'home_card',
      id: selected.card_id,
      real_name: selected.display_name,
    })
  }

  const isMember = Boolean(user?.id)
  const activeFilterLabel =
    HOME_SUBSCRIBER_FILTERS.find((f) => f.id === identity)?.label || 'Home Cards'

  return (
    <main className={`mx-auto max-w-[1440px] space-y-4 pb-16 ${isMember ? '-mt-5 md:-mt-7' : '-mt-2'}`}>
      <CompactPageHeader
        title="Home"
        searchId="home-search"
        searchValue={search}
        onSearchChange={setSearch}
        onSearchSubmit={(term) => setServerSearch(String(term || '').trim())}
        searchLabel="Search Home Cards"
        searchPlaceholder="Search names, ^usernames, or niches…"
        fixed={isMember}
        className={isMember ? '' : '!top-0'}
        innerClassName="mx-auto max-w-[1440px]"
      />

      {/* Sticky filter bar: subscriber types + 11 horizontal engagement filter chips + Clear */}
      <section
        aria-label="Filter Home Cards"
        className={`sticky z-10 -mx-4 border-b border-black/10 bg-[#F7F3EB]/95 px-4 py-2 backdrop-blur-md space-y-1.5 md:mx-0 md:px-0 ${
          isMember ? 'top-[116px] md:top-[124px]' : 'top-[56px] md:top-[64px]'
        }`}
      >
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {HOME_SUBSCRIBER_FILTERS.map((filter) => {
            const active = identity === filter.id
            return (
              <button
                key={filter.id}
                type="button"
                onClick={() => selectIdentity(filter.id)}
                aria-pressed={active}
                className={`min-h-8 shrink-0 whitespace-nowrap rounded-full border px-3 text-[12px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6] ${
                  active
                    ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                    : 'border-black/15 bg-white text-black/75 hover:border-black/40 hover:text-black'
                }`}
              >
                {filter.label}
              </button>
            )
          })}

          {(identity !== 'all' || engagement) && (
            <button
              type="button"
              onClick={() => {
                setIdentity('all')
                setEngagement('')
                setNextCursor(null)
                window.scrollTo({ top: 0, behavior: 'instant' })
              }}
              aria-label="Clear filter"
              className="inline-flex min-h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-bold text-black/60 hover:bg-black/[0.06] hover:text-black"
            >
              <X size={13} aria-hidden="true" />
              Clear
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Filter by engagement category"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
        >
          {ENGAGEMENT_TYPES.map((type) => {
            const active = engagement === type
            return (
              <button
                key={type}
                type="button"
                onClick={() => selectEngagement(type)}
                aria-pressed={active}
                className={`min-h-7 shrink-0 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6] ${
                  active
                    ? 'border-[#0A13E6] bg-[#E9ECFF] text-[#0A13E6]'
                    : 'border-black/10 bg-white/90 text-black/65 hover:border-black/30 hover:text-black'
                }`}
              >
                {type}
              </button>
            )
          })}
        </div>
      </section>

      {sponsoredPlacements.length > 0 && (
        <section
          aria-label="Sponsored placements"
          data-sponsored-section="true"
          className="rounded-2xl border border-[#D9DFF9] bg-white p-3.5 sm:p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#5B6387]">
              Sponsored
            </span>
            <span className="text-[11px] font-medium text-black/45">
              Paid corporate advertising · separate from subscriber cards
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {sponsoredPlacements.map((item) => {
              const href = item.cta_url || (item.business_slug ? `/business` : '/home')
              const isExternal = /^https?:\/\//i.test(href)
              const handleClick = () => {
                businessApi.recordSponsoredEvent(item.id, 'click').catch(() => {})
              }
              return (
                <article
                  key={item.id}
                  data-sponsored-id={item.id}
                  className="flex flex-col overflow-hidden rounded-xl border border-black/10 bg-[#F7F3EB]/45"
                >
                  {item.media_url && (
                    <div className="aspect-[16/9] w-full overflow-hidden bg-[#14192A]">
                      <img
                        src={item.media_url}
                        alt={item.title}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  )}
                  <div className="flex flex-1 flex-col gap-1.5 p-3">
                    <div className="flex items-center gap-2 min-w-0">
                      {item.business_logo_url ? (
                        <img
                          src={item.business_logo_url}
                          alt=""
                          className="h-5 w-5 shrink-0 rounded-full object-cover border border-black/10"
                        />
                      ) : (
                        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#0A13E6] text-[9px] font-black text-white">
                          {(item.business_name || 'B').slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span className="truncate text-[11px] font-bold text-[#101735]">
                        {item.business_name}
                      </span>
                      <span className="ml-auto shrink-0 text-[10px] font-bold uppercase tracking-wide text-[#0A13E6]">
                        Sponsored
                      </span>
                    </div>
                    <h3 className="text-[13px] font-black leading-snug text-[#101735]">{item.title}</h3>
                    {item.summary && (
                      <p className="line-clamp-2 text-[12px] leading-snug text-black/65">{item.summary}</p>
                    )}
                    <div className="mt-auto pt-1.5">
                      {isExternal ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={handleClick}
                          className="inline-flex min-h-8 items-center rounded-lg border border-[#0A13E6]/30 bg-white px-3 text-[11px] font-bold text-[#0A13E6] hover:border-[#0A13E6]"
                        >
                          {item.cta_label || 'Learn more'}
                        </a>
                      ) : (
                        <Link
                          to={href}
                          onClick={handleClick}
                          className="inline-flex min-h-8 items-center rounded-lg border border-[#0A13E6]/30 bg-white px-3 text-[11px] font-bold text-[#0A13E6] hover:border-[#0A13E6]"
                        >
                          {item.cta_label || 'Learn more'}
                        </Link>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="inline-flex min-h-9 items-center gap-1.5 font-bold underline"
          >
            <RefreshCw size={14} aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div
          aria-label="Loading Home Cards"
          className="grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        >
          {Array.from({ length: 10 }).map((_, index) => (
            <div key={index} className="space-y-2">
              <div className="aspect-square animate-pulse rounded-xl border border-black/10 bg-black/[0.06]" />
              <div className="h-3.5 w-3/4 animate-pulse rounded bg-black/[0.06]" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-black/[0.06]" />
            </div>
          ))}
        </div>
      ) : homeCards.length === 0 ? (
        <div className="rounded-2xl border border-black/10 bg-white px-6 py-16 text-center space-y-3">
          <p className="text-[14px] font-bold text-black/80">
            {serverSearch
              ? 'No Home Cards match your search yet.'
              : identity === 'all'
                ? 'No Home Cards in the discovery gallery yet.'
                : `No ${activeFilterLabel} Home Cards found yet.`}
          </p>
          {(identity !== 'all' || engagement || serverSearch) && (
            <button
              type="button"
              onClick={() => {
                setIdentity('all')
                setEngagement('')
                setSearch('')
                setServerSearch('')
              }}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-black/15 bg-white px-5 text-[12px] font-bold text-black/80 hover:border-black/40"
            >
              Show all Home Cards
            </button>
          )}
        </div>
      ) : (
        <section
          aria-label="Home Discovery Gallery"
          className="grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        >
          {homeCards.map((card) => (
            <HomeCard
              key={card.card_id}
              card={card}
              videoActive={!viewerCard && !nichesModalCard}
              onOpenMedia={handleOpenMedia}
              onOpenNiches={(selected) => {
                saveSnapshot()
                setNichesModalCard(selected)
              }}
              onBeforeNavigate={saveSnapshot}
            />
          ))}
        </section>
      )}

      {!loading && nextCursor && (
        <div ref={loadMoreRef} className="py-5 text-center">
          {loadingMore ? (
            <p role="status" className="text-[12px] font-semibold text-black/50">
              Loading more Home Cards…
            </p>
          ) : (
            <span className="sr-only">Scroll to load more Home Cards</span>
          )}
        </div>
      )}

      {viewerCard && (
        <HomeMediaViewer
          item={viewerCard}
          onClose={() => setViewerCard(null)}
          onNavigateProfile={(selected) => {
            trackNicheSignal(selected || viewerCard, 'profile_visit')
            saveSnapshot()
          }}
        />
      )}

      {nichesModalCard && (
        <SubscriberNichesModal
          subscriber={nichesModalCard}
          onClose={() => setNichesModalCard(null)}
          onNavigateProfile={() => {
            trackNicheSignal(nichesModalCard, 'profile_visit')
            saveSnapshot()
          }}
        />
      )}
    </main>
  )
}
