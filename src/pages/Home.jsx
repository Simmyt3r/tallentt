import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Play, RefreshCw, SlidersHorizontal, X } from 'lucide-react'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import HomeMediaViewer from '../components/HomeMediaViewer.jsx'
import HomeVideoCover from '../components/HomeVideoCover.jsx'
import SubscriberNichesModal from '../components/SubscriberNichesModal.jsx'
import HomeCardManagerModal from '../components/HomeCardManagerModal.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { api } from '../lib/api.js'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary.js'
import { HOME_VIDEO_PREVIEW_SECONDS } from '../../shared/homePost.js'
import { HOME_SUBSCRIBER_FILTERS } from '../../shared/homeSubscriber.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// Preserve loaded Home gallery, active identity filter, search, and scroll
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

function SubscriberCard({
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
  const additionalCount = isTalent ? Math.max(0, Number(card.additional_niches_count || 0)) : 0

  return (
    <article
      data-card-id={card.card_id}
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
              ? `Play cover video from ${displayName}`
              : hasMedia && !imgFailed
                ? `View ${displayName}'s picture`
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

      {/* Metadata strictly BELOW the square card — zero overlays, zero engagement types, zero pills */}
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
  const [search, setSearch] = useState(() => restored?.search || '')
  const [serverSearch, setServerSearch] = useState(() => restored?.serverSearch || '')
  const [cards, setCards] = useState(() => restored?.cards || [])
  const [nextCursor, setNextCursor] = useState(() => restored?.nextCursor || null)
  const [loading, setLoading] = useState(() => !restored)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [viewerCard, setViewerCard] = useState(null)
  const [nichesModalCard, setNichesModalCard] = useState(null)
  const [managerOpen, setManagerOpen] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)

  const loadMoreRef = useRef(null)
  const mountedRef = useRef(true)
  const requestIdRef = useRef(0)
  const skipInitialFetchRef = useRef(Boolean(restored))
  const snapshotStateRef = useRef({})
  snapshotStateRef.current = {
    userId: user?.id || null,
    cards,
    nextCursor,
    identity,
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

  useEffect(() => {
    const timer = setTimeout(() => setServerSearch(search.trim()), 280)
    return () => clearTimeout(timer)
  }, [search])

  // Fetch initial page whenever identity filter or search changes (race-safe).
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
      .getHomeSubscribers({ identity, search: serverSearch, limit: 24 })
      .then((data) => {
        if (reqId !== requestIdRef.current || !mountedRef.current) return
        const rawCards = Array.isArray(data?.cards) ? data.cards : []
        const seen = new Set()
        const deduped = rawCards.filter((card) => {
          if (!card?.card_id || seen.has(card.card_id)) return false
          seen.add(card.card_id)
          return true
        })
        setCards(deduped)
        setNextCursor(data?.nextCursor || null)
        homeSnapshot = {
          userId: user?.id || null,
          cards: deduped,
          nextCursor: data?.nextCursor || null,
          identity,
          search,
          serverSearch,
          scrollY: 0,
        }
      })
      .catch((err) => {
        if (reqId === requestIdRef.current && mountedRef.current) {
          setError(err?.message || 'Could not load Home discovery gallery.')
        }
      })
      .finally(() => {
        if (reqId === requestIdRef.current && mountedRef.current) setLoading(false)
      })
    return undefined
  }, [identity, serverSearch, reloadTick, user?.id])

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading || loadingMore) return
    const reqId = requestIdRef.current
    const activeIdentity = identity
    const activeSearch = serverSearch
    setLoadingMore(true)
    try {
      const data = await api.getHomeSubscribers({
        identity: activeIdentity,
        search: activeSearch,
        cursor: nextCursor,
        limit: 24,
      })
      if (!mountedRef.current || reqId !== requestIdRef.current) return
      setCards((prev) => {
        const seen = new Set(prev.map((c) => c.card_id))
        const appended = (data?.cards || []).filter((c) => c?.card_id && !seen.has(c.card_id))
        return appended.length ? [...prev, ...appended] : prev
      })
      setNextCursor(data?.nextCursor || null)
    } catch (err) {
      if (mountedRef.current && reqId === requestIdRef.current) {
        setError(err?.message || 'Could not load more subscribers.')
      }
    } finally {
      if (mountedRef.current && reqId === requestIdRef.current) setLoadingMore(false)
    }
  }, [nextCursor, loading, loadingMore, identity, serverSearch])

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
  }, [loading, loadingMore, nextCursor, cards.length, loadMore])

  const selectIdentity = (next) => {
    if (next === identity) return
    setIdentity(next)
    setNextCursor(null)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  const handleOpenMedia = (selected) => {
    saveSnapshot()
    trackNicheSignal(selected, 'view')
    setViewerCard({
      ...selected,
      kind: 'subscriber_card',
      id: selected.card_id,
      real_name: selected.display_name,
    })
  }

  const isMember = Boolean(user?.id)

  return (
    <main className={`mx-auto max-w-[1440px] space-y-4 pb-16 ${isMember ? '-mt-5 md:-mt-7' : '-mt-2'}`}>
      <CompactPageHeader
        title="Home"
        searchId="home-search"
        searchValue={search}
        onSearchChange={setSearch}
        onSearchSubmit={(term) => setServerSearch(String(term || '').trim())}
        searchLabel="Search Home subscribers"
        searchPlaceholder="Search names, ^usernames, or niches…"
        fixed={isMember}
        className={isMember ? '' : '!top-0'}
        innerClassName="mx-auto max-w-[1440px]"
      />

      {/* Identity-synced Home gallery filter bar (All · Talent · Client · Guest) — no engagement types on Home */}
      <section
        aria-label="Filter subscribers by identity"
        className={`sticky z-10 -mx-4 border-b border-black/10 bg-[#F7F3EB]/95 px-4 py-2 backdrop-blur-md md:mx-0 md:px-0 ${
          isMember ? 'top-[116px] md:top-[124px]' : 'top-[56px] md:top-[64px]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {HOME_SUBSCRIBER_FILTERS.map((filter) => {
              const active = identity === filter.id
              return (
                <button
                  key={filter.id}
                  type="button"
                  onClick={() => selectIdentity(filter.id)}
                  aria-pressed={active}
                  className={`min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[12px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6] ${
                    active
                      ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                      : 'border-black/15 bg-white text-black/75 hover:border-black/40 hover:text-black'
                  }`}
                >
                  {filter.label}
                </button>
              )
            })}

            {identity !== 'all' && (
              <button
                type="button"
                onClick={() => selectIdentity('all')}
                aria-label="Clear identity filter"
                className="inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-bold text-black/60 hover:bg-black/[0.06] hover:text-black"
              >
                <X size={13} aria-hidden="true" />
                Clear
              </button>
            )}
          </div>

          {isMember && (
            <button
              type="button"
              onClick={() => setManagerOpen(true)}
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-black/15 bg-white px-3 text-[12px] font-bold text-black/80 transition hover:border-black/40 hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
            >
              <SlidersHorizontal size={13} aria-hidden="true" />
              <span className="hidden sm:inline">My card &amp; niches</span>
              <span className="sm:hidden">My card</span>
            </button>
          )}
        </div>
      </section>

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
          aria-label="Loading subscriber discovery gallery"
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
      ) : cards.length === 0 ? (
        <div className="rounded-2xl border border-black/10 bg-white px-6 py-16 text-center space-y-3">
          <p className="text-[14px] font-bold text-black/80">
            {serverSearch
              ? 'No subscribers match your search yet.'
              : identity === 'all'
                ? 'No subscribers in the discovery gallery yet.'
                : `No ${identity} cards found yet.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {(identity !== 'all' || serverSearch) && (
              <button
                type="button"
                onClick={() => {
                  setIdentity('all')
                  setSearch('')
                  setServerSearch('')
                }}
                className="inline-flex min-h-10 items-center justify-center rounded-full border border-black/15 bg-white px-5 text-[12px] font-bold text-black/80 hover:border-black/40"
              >
                Show all subscribers
              </button>
            )}
            {isMember && (
              <button
                type="button"
                onClick={() => setManagerOpen(true)}
                className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white"
              >
                Set up my Home card
              </button>
            )}
          </div>
        </div>
      ) : (
        <section
          aria-label="Subscriber discovery gallery"
          className="grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        >
          {cards.map((card) => (
            <SubscriberCard
              key={card.card_id}
              card={card}
              videoActive={!viewerCard && !nichesModalCard && !managerOpen}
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
              Loading more subscribers…
            </p>
          ) : (
            <span className="sr-only">Scroll to load more subscribers</span>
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

      {managerOpen && (
        <HomeCardManagerModal
          onClose={() => setManagerOpen(false)}
          onSaved={() => {
            homeSnapshot = null
            setReloadTick((t) => t + 1)
          }}
        />
      )}
    </main>
  )
}
