import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Clapperboard, Layers, MoreVertical, Play, Plus, Check } from 'lucide-react'
import CompactPageHeader from './CompactPageHeader.jsx'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { UUID_RE, nextLap, shareShowroomPost, showroomPath } from '../lib/showroom'
import { getPrimaryIdentity, identityFromHat, normalizeUsername } from '../lib/profile.js'
import { craftHatPurpose } from '../../shared/hatPurpose.js'
import AddShowroomMedia from './AddShowroomMedia'
import ShowroomDetailModal from './ShowroomDetailModal'
import ShowroomPost from './ShowroomPost'
import ShowroomReportDialog from './ShowroomReportDialog.jsx'
import ShowroomLikersDialog from './ShowroomLikersDialog.jsx'
import ShowroomReels from './ShowroomReels.jsx'
import ShowroomReelsRail from './ShowroomReelsRail.jsx'
import ShowroomCascade, { MiniShowroomHeader } from './ShowroomCascade.jsx'
import HomeVideoCover from './HomeVideoCover.jsx'
import HomeMediaViewer from './HomeMediaViewer.jsx'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary.js'
import { HOME_VIDEO_PREVIEW_SECONDS } from '../../shared/homePost.js'
import { shareSignedWorkPassVideo } from '../lib/workPassVideoShare.js'
import { canOfferShowroomAd, SHOWROOM_AD_POLICY } from '../../shared/showroomAdPolicy.js'
import PremiumDiscoveryStrip from './PremiumDiscoveryStrip.jsx'
import ContextualMatchesRail from './ContextualMatchesRail.jsx'

const keyToId = (key) => {
  const idx = key.indexOf('~')
  return idx === -1 ? key : key.slice(0, idx)
}
const VIDEO_AD_SESSION_KEY = 'chombutar-showroom-preview-ad-count-v1'

function sessionAdCount() {
  if (typeof sessionStorage === 'undefined') return 0
  try {
    const n = Number(sessionStorage.getItem(VIDEO_AD_SESSION_KEY) || 0)
    return Number.isInteger(n) ? Math.min(SHOWROOM_AD_POLICY.maximumAdsPerSession, Math.max(0, n)) : 0
  } catch {
    return 0
  }
}

// Showroom — independent talent showcase interface preserving:
// - Global View (default continuous scroll of showcases)
// - Cascade View (directory of Showroom subscribers with View buttons)
// - Individual Subscriber Mini Showroom (same layout/filters scoped to one subscriber)
// Switched via the vertical three-dot menu (⋮) near the Showroom page title.
export default function Showroom() {
  const { user } = useAuth()
  const { postId } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const modalOpen = Boolean(postId)

  const initialParams = useMemo(() => new URLSearchParams(location.search), [location.search])
  const showroomMode = initialParams.get('view') === 'cascade' ? 'cascade' : 'global'
  const miniCreatorUsername = showroomMode === 'cascade'
    ? String(initialParams.get('creator') || '').trim().replace(/^[@^]+/, '')
    : ''
  const isCascadeDirectory = showroomMode === 'cascade' && !miniCreatorUsername
  const isMiniShowroom = showroomMode === 'cascade' && Boolean(miniCreatorUsername)

  // ── vertical three-dot view menu ──────────────────────────────────────
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)

  useEffect(() => {
    if (!menuOpen) return undefined
    const onPointerDown = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const switchShowroomMode = useCallback(
    (nextMode) => {
      setMenuOpen(false)
      const params = new URLSearchParams(location.search)
      params.delete('creator')
      if (nextMode === 'cascade') params.set('view', 'cascade')
      else params.delete('view')
      const qs = params.toString()
      navigate({ pathname: '/showroom', search: qs ? `?${qs}` : '' })
    },
    [location.search, navigate],
  )

  const openMiniShowroom = useCallback(
    (username) => {
      const clean = String(username || '').trim().replace(/^[@^]+/, '')
      if (!clean) return
      const params = new URLSearchParams()
      params.set('view', 'cascade')
      params.set('creator', clean)
      navigate({ pathname: '/showroom', search: `?${params.toString()}` })
      window.scrollTo({ top: 0, behavior: 'instant' })
    },
    [navigate],
  )

  const backToCascade = useCallback(() => {
    const params = new URLSearchParams()
    params.set('view', 'cascade')
    navigate({ pathname: '/showroom', search: `?${params.toString()}` })
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [navigate])

  // ── data ──────────────────────────────────────────────────────────────
  const [hatMap, setHatMap] = useState({})
  const [listIds, setListIds] = useState([])
  const [homePosts, setHomePosts] = useState([])
  const [activeHomePost, setActiveHomePost] = useState(null)
  const [creatorProfile, setCreatorProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [search, setSearch] = useState(() => new URLSearchParams(location.search).get('q') || '')
  const [serverSearch, setServerSearch] = useState('')
  const [view, setView] = useState('for_you')
  const [category, setCategory] = useState('')
  const [categories, setCategories] = useState([])
  const [nextCursor, setNextCursor] = useState(null)
  const [galleryCursor, setGalleryCursor] = useState(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [nearbyAvailable, setNearbyAvailable] = useState(true)
  const [postState, setPostState] = useState({ id: null, state: 'idle' })
  const [retryTick, setRetryTick] = useState(0)

  // Opt-in Reels overlay synced with ?mode=reels so Back/refresh work naturally.
  const [reelsOpen, setReelsOpen] = useState(() => new URLSearchParams(location.search).get('mode') === 'reels')
  const [reelsStartId, setReelsStartId] = useState(null)

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const query = params.get('q')
    if (query !== null) setSearch((current) => (current === query ? current : query))
    if (params.get('focus') === 'search') document.getElementById('showroom-search')?.focus()
    setReelsOpen(params.get('mode') === 'reels')
  }, [location.search])

  // Listen for context-aware global '+' trigger inside Showroom.
  useEffect(() => {
    const openCreate = () => {
      if (user?.id) setShowAdd(true)
    }
    const onHomePostCreated = (event) => {
      const created = event?.detail
      if (!created?.id) return
      setHomePosts((prev) => [created, ...prev.filter((item) => item.id !== created.id)])
    }
    window.addEventListener('chombutar:open-showroom-create', openCreate)
    window.addEventListener('chombutar:home-post-created', onHomePostCreated)
    return () => {
      window.removeEventListener('chombutar:open-showroom-create', openCreate)
      window.removeEventListener('chombutar:home-post-created', onHomePostCreated)
    }
  }, [user?.id])

  // ── ui ────────────────────────────────────────────────────────────────
  const [muted, setMuted] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [reportHat, setReportHat] = useState(null)
  const [likersHat, setLikersHat] = useState(null)
  const [toast, setToast] = useState('')
  const [pageVisible, setPageVisible] = useState(() => !document.hidden)
  const [activeKey, setActiveKey] = useState(null)
  const [sponsoredVideo, setSponsoredVideo] = useState(null)
  const adVisitsRef = useRef({ seen: new Set(), attempted: new Set(), started: new Set(), shownCount: sessionAdCount(), lastShownAt: 0 })
  const videoAdLookupDisabledRef = useRef(false)

  // ── endless sequence ──────────────────────────────────────────────────
  const [seq, setSeq] = useState([])

  const loadMoreRef = useRef(null)
  const loadMoreHandlerRef = useRef(null)
  const lapCooldownRef = useRef(0)
  const hatMapRef = useRef(hatMap)
  const seqRef = useRef(seq)
  const filteredRef = useRef([])
  const lastResetRef = useRef(null)
  const ioRef = useRef(null)
  const intersectingRatiosRef = useRef(new Map())
  const feedViewedRef = useRef(new Set())
  const discoverySessionsRef = useRef(new Map())
  const completedDiscoveriesRef = useRef(new Set())
  const discoveryProofRef = useRef(new Set())
  const modalViewedRef = useRef(new Set())
  const likingRef = useRef(new Set())
  const closingRef = useRef(false)
  const toastTimer = useRef(0)
  const fromShowroomRef = useRef(false)

  hatMapRef.current = hatMap
  seqRef.current = seq
  fromShowroomRef.current = Boolean(location.state?.fromShowroom)

  useEffect(() => {
    const timer = setTimeout(() => setServerSearch(normalizeUsername(search).trim()), 280)
    return () => clearTimeout(timer)
  }, [search])

  const filters = useMemo(
    () => ({
      view,
      category,
      search: serverSearch,
      ...(miniCreatorUsername ? { creator: miniCreatorUsername } : {}),
    }),
    [view, category, serverSearch, miniCreatorUsername],
  )
  const filtersKey = [view, category, serverSearch, miniCreatorUsername].join('|')
  const filtersKeyRef = useRef(filtersKey)
  filtersKeyRef.current = filtersKey

  const applyShowroomList = useCallback((data, append = false) => {
    const commercial = data.hats || []
    const showcases = data.galleryPosts || []
    const hats = []
    let i = 0
    let j = 0
    while (i < commercial.length || j < showcases.length) {
      for (let n = 0; n < 2 && i < commercial.length; n++) hats.push(commercial[i++])
      if (j < showcases.length) hats.push(showcases[j++])
      if (i >= commercial.length && j < showcases.length) hats.push(showcases[j++])
    }
    setHatMap((prev) => {
      const next = { ...prev }
      for (const hat of hats) next[hat.id] = hat
      return next
    })
    setListIds((prev) => {
      if (!append) return hats.map((hat) => hat.id)
      const seen = new Set(prev)
      return [...prev, ...hats.filter((hat) => !seen.has(hat.id)).map((hat) => hat.id)]
    })
    if (!append || data.nextCursor !== undefined) setNextCursor(data.nextCursor || null)
    if (!append || data.galleryNextCursor !== undefined) setGalleryCursor(data.galleryNextCursor || null)
    setNearbyAvailable(data.nearbyAvailable !== false)
    if (Array.isArray(data.categories) && data.categories.length > 0) setCategories(data.categories)
    if (!append && Array.isArray(data.homePosts)) setHomePosts(data.homePosts)
    if (!append && data.creatorProfile !== undefined) setCreatorProfile(data.creatorProfile || null)
  }, [])

  useEffect(() => {
    if (isCascadeDirectory) return undefined
    let cancelled = false
    setLoading(true)
    setLoadError('')
    setListIds([])
    setSeq([])
    setNextCursor(null)
    setGalleryCursor(null)
    if (!miniCreatorUsername) setCreatorProfile(null)

    api
      .getShowroom(filters, reloadTick > 0 ? { cache: 'no-store' } : undefined)
      .then((data) => {
        if (cancelled) return
        applyShowroomList(data)
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error?.message || 'Could not load Showroom.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [applyShowroomList, filters, isCascadeDirectory, miniCreatorUsername, reloadTick])

  const refreshFeed = useCallback(async () => {
    if (isCascadeDirectory) return
    try {
      const data = await api.getShowroom(filters, { cache: 'no-store' })
      applyShowroomList(data)
    } catch (error) {
      console.error(error)
    }
  }, [applyShowroomList, filters, isCascadeDirectory])

  const loadMore = useCallback(async () => {
    const canMore = Boolean(nextCursor || galleryCursor)
    if (!canMore || loading || loadingMore || isCascadeDirectory) return
    setLoadingMore(true)
    const requestedKey = filtersKey
    try {
      const data = nextCursor
        ? await api.getShowroom({ ...filters, cursor: nextCursor })
        : await api.getGalleryFeed({ ...filters, before: galleryCursor }).then((page) => ({
            galleryPosts: page.posts,
            galleryNextCursor: page.nextCursor,
          }))
      if (filtersKeyRef.current === requestedKey) applyShowroomList(data, true)
    } catch (error) {
      if (filtersKeyRef.current === requestedKey) setToast(error.message || 'Could not load more posts.')
    } finally {
      setLoadingMore(false)
    }
  }, [applyShowroomList, filters, filtersKey, nextCursor, galleryCursor, loading, loadingMore, isCascadeDirectory])

  const patchHat = useCallback((id, patch) => {
    setHatMap((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...patch } } : prev))
  }, [])

  const filteredIds = useMemo(() => {
    const q = normalizeUsername(search).toLowerCase()
    return listIds.filter((id) => {
      const h = hatMap[id]
      if (!h) return false
      if (!q) return true
      return (
        (h.media?.[0]?.caption || '').toLowerCase().includes(q) ||
        (craftHatPurpose(h) || '').toLowerCase().includes(q) ||
        (h.username || '').toLowerCase().includes(q) ||
        (h.owner_full_name || '').toLowerCase().includes(q) ||
        (h.hat_title || '').toLowerCase().includes(q) ||
        (h.hat_name || '').toLowerCase().includes(q) ||
        (h.engagement_niche || '').toLowerCase().includes(q) ||
        (h.category || '').toLowerCase().includes(q) ||
        (h.skills || []).some((s) => s.toLowerCase().includes(q))
      )
    })
  }, [listIds, hatMap, search])

  const reelItems = useMemo(
    () => filteredIds.map((id) => hatMap[id]).filter(Boolean),
    [filteredIds, hatMap],
  )

  const idsSig = filteredIds.join('|')
  filteredRef.current = filteredIds
  const resetKey = [view, category, serverSearch, miniCreatorUsername].join('|')

  useEffect(() => {
    if (loading || isCascadeDirectory) return
    const ids = filteredRef.current
    const prev = seqRef.current
    if (lastResetRef.current !== resetKey || prev.length === 0) {
      if (!(ids.length === 0 && prev.length === 0)) {
        setSeq(ids.map((id) => ({ key: `${id}~0`, id })))
        intersectingRatiosRef.current.clear()
        setActiveKey(null)
      }
      if (lastResetRef.current !== null && lastResetRef.current !== resetKey) {
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
    } else {
      const allowed = new Set(ids)
      const next = prev.filter((it) => allowed.has(it.id))
      const existing = new Set(next.map((item) => item.id))
      for (const id of ids) {
        if (!existing.has(id)) next.push({ key: `${id}~0`, id })
      }
      if (next.length !== prev.length) setSeq(next)
    }
    lastResetRef.current = resetKey
  }, [loading, isCascadeDirectory, resetKey, idsSig])

  const hasMoreApi = Boolean(nextCursor || galleryCursor)

  const appendNextLap = useCallback(() => {
    const now = Date.now()
    if (now - lapCooldownRef.current < 160) return
    if (loading || loadingMore || hasMoreApi || isMiniShowroom || filteredRef.current.length < 2) return
    lapCooldownRef.current = now
    setSeq((previous) => {
      if (!previous.length) return previous
      const ids = filteredRef.current
      const prior = previous.slice(-ids.length).map((item) => item.id)
      return [
        ...previous,
        ...nextLap(ids, previous[previous.length - 1].id, prior).map((id, index) => ({
          id,
          key: `${id}~${previous.length + index}`,
        })),
      ]
    })
  }, [loading, loadingMore, hasMoreApi, isMiniShowroom])

  loadMoreHandlerRef.current = () => {
    if (hasMoreApi) loadMore()
    else appendNextLap()
  }

  useEffect(() => {
    if (loading || loadingMore || isCascadeDirectory || seq.length === 0) return undefined
    const node = loadMoreRef.current
    if (!node) return undefined
    const canContinue = Boolean(hasMoreApi || (!isMiniShowroom && filteredRef.current.length >= 2))
    if (!canContinue) return undefined

    const checkNearBottom = () => {
      const rect = node.getBoundingClientRect()
      if (rect.top <= window.innerHeight + 500) {
        if (hasMoreApi || window.scrollY > 20 || seqRef.current.length < 4) {
          loadMoreHandlerRef.current?.()
        }
      }
    }

    let observer
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) checkNearBottom()
        },
        { rootMargin: '500px 0px' },
      )
      observer.observe(node)
    }
    window.addEventListener('scroll', checkNearBottom, { passive: true })
    document.body.addEventListener('scroll', checkNearBottom, { passive: true })
    const raf = requestAnimationFrame(checkNearBottom)
    return () => {
      cancelAnimationFrame(raf)
      observer?.disconnect()
      window.removeEventListener('scroll', checkNearBottom)
      document.body.removeEventListener('scroll', checkNearBottom)
    }
  }, [loading, loadingMore, isCascadeDirectory, isMiniShowroom, hasMoreApi, seq.length, idsSig])

  const observePost = useCallback((el) => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    let io = ioRef.current
    if (!io) {
      io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const key = entry.target.dataset.postKey
            if (!key) continue
            if (entry.isIntersecting && entry.intersectionRatio >= 0.25) {
              intersectingRatiosRef.current.set(key, entry.intersectionRatio)
            } else {
              intersectingRatiosRef.current.delete(key)
            }
          }
          let bestKey = null
          let bestRatio = 0
          for (const [k, ratio] of intersectingRatiosRef.current.entries()) {
            if (ratio >= bestRatio) {
              bestRatio = ratio
              bestKey = k
            }
          }
          setActiveKey(bestKey)
        },
        { root: null, threshold: [0, 0.25, 0.5, 0.75, 1] },
      )
      ioRef.current = io
    }
    io.observe(el)
    const key = el.dataset.postKey
    return () => {
      io.unobserve(el)
      intersectingRatiosRef.current.delete(key)
    }
  }, [])

  useEffect(
    () => () => {
      ioRef.current?.disconnect()
      ioRef.current = null
    },
    [],
  )

  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  useEffect(() => {
    if (!activeKey || modalOpen || reelsOpen || !pageVisible || view === 'top12') setSponsoredVideo(null)
    else setSponsoredVideo((current) => (current && current.postKey !== activeKey ? null : current))
  }, [activeKey, modalOpen, reelsOpen, pageVisible, view])

  useEffect(() => {
    if (!activeKey || modalOpen || reelsOpen || !pageVisible || sponsoredVideo || isCascadeDirectory) return undefined
    const id = keyToId(activeKey)
    const hat = hatMapRef.current[id]
    if (!hat) return undefined
    const session = adVisitsRef.current
    session.seen.add(id)
    if (
      !canOfferShowroomAd({
        enabled: !videoAdLookupDisabledRef.current,
        view,
        hasSearch: !!serverSearch,
        postCount: session.seen.size,
        shownCount: session.shownCount,
        lastShownAt: session.lastShownAt,
        hasActiveAd: Boolean(sponsoredVideo),
        hasDialog: modalOpen || reelsOpen,
        isVisible: pageVisible,
        eligibleHat: hat.role === 'talent' && !hat.is_entertainment && hat.active !== false,
        alreadyAttempted: session.attempted.has(id),
      })
    ) {
      return undefined
    }
    session.attempted.add(id)
    let cancelled = false
    api
      .getShowroomVideoAd(id)
      .then((data) => {
        if (cancelled) return
        if (!data?.enabled) {
          videoAdLookupDisabledRef.current = true
          return
        }
        const candidate = data.placements?.[id]
        if (candidate?.hat_id === id && candidate.video_url && Date.parse(candidate.ends_at) > Date.now()) {
          setSponsoredVideo({ postKey: activeKey, ad: candidate })
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [activeKey, modalOpen, reelsOpen, pageVisible, sponsoredVideo, view, serverSearch, isCascadeDirectory])

  const onSponsorVideoStarted = useCallback((id) => {
    const tracker = adVisitsRef.current
    if (tracker.started.has(id)) return
    tracker.started.add(id)
    tracker.shownCount = Math.min(SHOWROOM_AD_POLICY.maximumAdsPerSession, tracker.shownCount + 1)
    tracker.lastShownAt = tracker.seen.size
    try {
      sessionStorage.setItem(VIDEO_AD_SESSION_KEY, String(tracker.shownCount))
    } catch {
      /* browser storage unavailable */
    }
  }, [])
  const onSponsorVideoDismiss = useCallback(() => setSponsoredVideo(null), [])

  useEffect(() => {
    if (!activeKey || modalOpen || reelsOpen || isCascadeDirectory) return
    const id = keyToId(activeKey)
    const hat = hatMapRef.current[id]
    if (!hat || hat.media?.[0]?.type !== 'video' || feedViewedRef.current.has(id)) return
    feedViewedRef.current.add(id)
    if (hat.is_entertainment) api.galleryAction('view_gallery', id).catch(() => {})
    else api.recordView(id).catch(() => {})
  }, [activeKey, modalOpen, reelsOpen, isCascadeDirectory, patchHat])

  const completeDiscovery = useCallback(async (id) => {
    if (completedDiscoveriesRef.current.has(id) || document.hidden) return
    const promise = discoverySessionsRef.current.get(id)
    if (!promise) return
    const session = await promise
    if (!session?.session_id) return
    try {
      const result = await api.discoveryAction('discovery_complete', { session_id: session.session_id })
      if (['awarded', 'held', 'rejected'].includes(result.status)) completedDiscoveriesRef.current.add(id)
    } catch (error) {
      if (error?.status !== 409 && error?.status !== 410) console.warn('Discovery proof not completed', error)
    }
  }, [])

  const recordDiscoveryProof = useCallback(
    async (id, kind, extra = {}) => {
      if (document.hidden || completedDiscoveriesRef.current.has(id)) return
      const session = await discoverySessionsRef.current.get(id)
      if (!session?.session_id) return
      try {
        await api.discoveryAction('discovery_evidence', {
          session_id: session.session_id,
          kind,
          ...extra,
        })
        discoveryProofRef.current.add(id)
        void completeDiscovery(id)
      } catch (error) {
        if (error?.status !== 409 && error?.status !== 410 && error?.status !== 503) {
          console.warn('Discovery evidence could not be recorded', error)
        }
      }
    },
    [completeDiscovery],
  )

  const handleSave = useCallback(
    async (id, saved) => {
      const result = await api.saveHat(id, saved)
      if (result.saved) {
        discoveryProofRef.current.add(id)
        void completeDiscovery(id)
      }
      return result
    },
    [completeDiscovery],
  )

  const handleSecondMedia = useCallback(
    (id, mediaId) => {
      void recordDiscoveryProof(id, 'second_media', { media_id: mediaId })
    },
    [recordDiscoveryProof],
  )

  const toggleLike = useCallback(
    async (id) => {
      const hat = hatMapRef.current[id]
      if (!hat || likingRef.current.has(id)) return
      likingRef.current.add(id)
      const next = !hat.liked_by_me
      const prevLikes = hat.likes || 0
      patchHat(id, { liked_by_me: next, likes: Math.max(0, prevLikes + (next ? 1 : -1)) })
      try {
        if (hat.is_entertainment) await api.galleryAction('like_gallery', id)
        else await api.toggleLike(id)
        if (next && !hat.is_entertainment) void completeDiscovery(id)
      } catch {
        patchHat(id, { liked_by_me: !next, likes: prevLikes })
      } finally {
        likingRef.current.delete(id)
      }
    },
    [patchHat, completeDiscovery],
  )

  const notify = useCallback((message) => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2400)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const removeOwnPost = useCallback(
    async (id) => {
      const post = hatMapRef.current[id]
      if (!post || post.user_id !== user?.id) return
      if (
        !window.confirm(
          post.is_entertainment
            ? 'Delete this entertainment post?'
            : 'Remove from Showroom? Your Hat and existing deals will remain unchanged.',
        )
      ) {
        return
      }
      try {
        if (post.is_entertainment) await api.galleryAction('delete_gallery', id)
        else await api.removeOwnShowroomPost(id)
        setListIds((previous) => previous.filter((item) => item !== id))
        setSeq((previous) => previous.filter((item) => item.id !== id))
        setHatMap((previous) => {
          const next = { ...previous }
          delete next[id]
          return next
        })
        notify(post.is_entertainment ? 'Showcase post deleted.' : 'Removed from Showroom. Your Hat is still in My Hats.')
        if (window.location.pathname === showroomPath(id)) navigate('/showroom', { replace: true })
      } catch (error) {
        notify(error?.message || 'Could not remove the Showroom post.')
      }
    },
    [navigate, notify, user?.id],
  )

  const handleShare = useCallback(
    async (hat) => {
      const clip = (hat.media || []).find((item) => item.type === 'video' && item.url)
      if (clip) {
        notify('Preparing a video with its signed Niche Card badge…')
        try {
          const outcome = await shareSignedWorkPassVideo({ url: clip.url, username: hat.username })
          if (outcome === 'downloaded') notify('Branded video saved. Share the downloaded file.')
        } catch (err) {
          notify(err.message || 'Could not export branded video.')
        }
        return
      }
      const result = await shareShowroomPost({ id: hat.id, name: getPrimaryIdentity(identityFromHat(hat)) })
      if (result === 'copied') notify('Link copied')
      else if (result === 'failed') notify("Couldn't copy the link")
      if (['copied', 'shared'].includes(result) && modalOpen && postId === hat.id && !hat.is_entertainment) {
        void recordDiscoveryProof(hat.id, 'share', { confirmed: true })
      }
    },
    [notify, modalOpen, postId, recordDiscoveryProof],
  )

  const openReels = useCallback(
    (startId = null) => {
      setReelsStartId(startId)
      setReelsOpen(true)
      const params = new URLSearchParams(location.search)
      params.set('mode', 'reels')
      navigate({ pathname: location.pathname, search: `?${params.toString()}` }, { replace: false })
    },
    [location.pathname, location.search, navigate],
  )

  const closeReels = useCallback(() => {
    setReelsOpen(false)
    setReelsStartId(null)
    const params = new URLSearchParams(location.search)
    if (params.has('mode')) {
      params.delete('mode')
      const nextSearch = params.toString()
      navigate({ pathname: location.pathname, search: nextSearch ? `?${nextSearch}` : '' }, { replace: true })
    }
  }, [location.pathname, location.search, navigate])

  const openDetail = useCallback(
    (id, keepReels = false) => {
      const target = showroomPath(id)
      if (window.location.pathname === target) return
      closingRef.current = false
      const params = new URLSearchParams(location.search)
      if (keepReels) params.set('mode', 'reels')
      else params.delete('mode')
      const qs = params.toString()
      navigate(`${target}${qs ? `?${qs}` : ''}`, { state: { fromShowroom: true } })
    },
    [location.search, navigate],
  )

  const openDetailFromReels = useCallback(
    (id) => {
      setReelsStartId(id)
      openDetail(id, true)
    },
    [openDetail],
  )

  const closeDetail = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    if (fromShowroomRef.current) navigate(-1)
    else navigate('/showroom', { replace: true })
  }, [navigate])
  useEffect(() => {
    if (!postId) closingRef.current = false
  }, [postId])

  const selectRelated = useCallback(
    (id) => {
      navigate(showroomPath(id), { replace: true, state: { fromShowroom: fromShowroomRef.current } })
    },
    [navigate],
  )

  useEffect(() => {
    if (!postId || loading) return undefined
    if (hatMapRef.current[postId]) return undefined
    if (!UUID_RE.test(postId)) {
      setPostState({ id: postId, state: 'unavailable' })
      return undefined
    }
    let cancelled = false
    setPostState({ id: postId, state: 'loading' })
    Promise.all([
      api
        .getGalleryPost(postId)
        .then(({ post }) => ({ hat: post, visibility: { hidden: false } }))
        .catch((error) => {
          if (error?.status !== 404 && error?.status !== 503) throw error
          return Promise.all([api.getHat(postId), api.getShowroomVisibility(postId)]).then(([{ hat }, visibility]) => ({
            hat,
            visibility,
          }))
        }),
    ])
      .then(([{ hat, visibility }]) => {
        if (cancelled) return
        if (!hat || visibility.hidden || hat.active === false || (!hat.is_entertainment && hat.role !== 'talent')) {
          setPostState({ id: postId, state: 'unavailable' })
          return
        }
        setHatMap((prev) => ({ ...prev, [hat.id]: hat }))
        setPostState({ id: postId, state: 'ready' })
      })
      .catch((err) => {
        if (!cancelled) setPostState({ id: postId, state: err?.status === 404 ? 'unavailable' : 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [postId, loading, retryTick])

  const activeHat = postId ? hatMap[postId] || null : null
  const activeHatId = activeHat?.id

  useEffect(() => {
    if (
      !modalOpen ||
      !pageVisible ||
      !activeHat ||
      activeHat.is_entertainment ||
      activeHat.role !== 'talent' ||
      !user?.id ||
      activeHat.user_id === user.id
    ) {
      return undefined
    }
    const id = activeHat.id
    if (!discoverySessionsRef.current.has(id)) {
      discoverySessionsRef.current.set(id, api.discoveryAction('discovery_open', { hat_id: id }).catch(() => null))
    }
    let active = true
    const ping = () => {
      if (document.hidden || !active || completedDiscoveriesRef.current.has(id)) return
      discoverySessionsRef.current.get(id)?.then((session) => {
        if (active && session?.session_id && !document.hidden) {
          api.discoveryAction('discovery_heartbeat', { session_id: session.session_id, visible: true }).catch(() => {})
        }
      })
    }
    const ticker = setInterval(ping, 2800)
    const finalCheck = setTimeout(() => {
      if (active && (hatMapRef.current[id]?.liked_by_me || discoveryProofRef.current.has(id))) {
        void completeDiscovery(id)
      }
    }, 11800)
    return () => {
      active = false
      clearInterval(ticker)
      clearTimeout(finalCheck)
    }
  }, [modalOpen, pageVisible, activeHatId, user?.id, completeDiscovery])

  let modalStatus = 'loading'
  if (activeHat) modalStatus = 'ready'
  else if (!loading && postState.id === postId && postState.state !== 'ready') modalStatus = postState.state

  useEffect(() => {
    if (!postId) {
      modalViewedRef.current.clear()
      return
    }
    const hat = hatMapRef.current[postId]
    if (!hat || modalViewedRef.current.has(postId)) return
    modalViewedRef.current.add(postId)
    if (hat.is_entertainment) api.galleryAction('view_gallery', postId).catch(() => {})
    else api.recordView(postId).catch(() => {})
  }, [postId, activeHatId, patchHat])

  const related = useMemo(() => {
    if (!postId) return []
    const ids = filteredRef.current
    const i = ids.indexOf(postId)
    const rotated = i === -1 ? ids : [...ids.slice(i + 1), ...ids.slice(0, i)]
    return rotated.filter((id) => id !== postId).map((id) => hatMap[id]).filter(Boolean)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId, idsSig, hatMap])

  const showReelsRail = !isCascadeDirectory && !serverSearch && view !== 'top12' && reelItems.length > 0

  let body
  if (isCascadeDirectory) {
    body = <ShowroomCascade search={serverSearch} onOpenCreator={openMiniShowroom} />
  } else if (loading) {
    body = (
      <div className="-mx-4 sm:mx-0 flex min-h-[260px] items-center justify-center rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-black/15 bg-white animate-pulse">
        <p className="text-black/40 text-[13px] font-medium">Loading showroom…</p>
      </div>
    )
  } else if (loadError && listIds.length === 0) {
    body = (
      <div className="-mx-4 sm:mx-0 rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-red-200 bg-red-50 py-14 px-4 text-center space-y-3">
        <p className="text-red-700 text-[13px] font-medium">{loadError}</p>
        <button
          type="button"
          onClick={() => {
            setLoadError('')
            setLoading(true)
            setReloadTick((t) => t + 1)
          }}
          className="tw-btn-ghost h-10 px-5 text-[13px] inline-flex items-center justify-center"
        >
          Try again
        </button>
      </div>
    )
  } else if (listIds.length === 0 && homePosts.length === 0) {
    body = (
      <div className="-mx-4 sm:mx-0 bg-white px-6 py-14 text-center sm:rounded-2xl border-y border-x-0 sm:border border-black/15 space-y-3">
        <p className="text-black/60 text-[13.5px] font-medium">
          {isMiniShowroom
            ? 'This subscriber has no eligible Showroom showcases in this filter yet.'
            : view === 'near' && !nearbyAvailable
              ? 'Add your LGA in Profile to discover talents near you.'
              : 'No Showroom posts have been published in this view yet.'}
        </p>
        {user?.id && !isMiniShowroom && (
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#0A13E6] px-5 text-[12.5px] font-bold text-white border-[1.5px] border-black hover:bg-black transition"
          >
            <Plus size={15} aria-hidden="true" />
            <span>Post to Showroom</span>
          </button>
        )}
      </div>
    )
  } else if (listIds.length === 0 && homePosts.length > 0) {
    body = null
  } else if (filteredIds.length === 0) {
    body = (
      <div className="-mx-4 sm:mx-0 bg-white px-6 py-16 text-center sm:rounded-2xl border-y border-x-0 sm:border border-black/15">
        <p className="text-black/45 text-[13px] font-medium">No showcases match your search.</p>
      </div>
    )
  } else {
    body = (
      <section aria-label="Showroom posts" className="sr-feed-list space-y-1.5 sm:space-y-2.5">
        {seq.map((it, idx) => {
          const rawId = keyToId(it.id)
          const hat = hatMap[rawId]
          if (!hat) return null
          const railAfterFirst = showReelsRail && idx === 0
          return (
            <Fragment key={it.key}>
              <ShowroomPost
                postKey={it.key}
                hat={hat}
                playing={it.key === activeKey && !modalOpen && !reelsOpen && pageVisible && sponsoredVideo?.postKey !== it.key}
                showSponsoredBanner={view!=='top12'}
                videoAd={
                  it.key === activeKey && !modalOpen && !reelsOpen && pageVisible && view!=='top12' && sponsoredVideo?.postKey === it.key
                    ? sponsoredVideo.ad
                    : null
                }
                onVideoAdDismiss={onSponsorVideoDismiss}
                onVideoAdStarted={onSponsorVideoStarted}
                muted={muted}
                onMutedChange={setMuted}
                onLike={toggleLike}
                onShowLikes={user?.id && hat.user_id === user.id ? setLikersHat : undefined}
                onShare={handleShare}
                onReport={user?.id && hat.user_id !== user.id ? setReportHat : undefined}
                onDelete={user?.id && hat.user_id === user.id ? removeOwnPost : undefined}
                onView={openDetail}
                observe={observePost}
              />
              {railAfterFirst && <ShowroomReelsRail items={reelItems} onOpenReel={openReels} />}
            </Fragment>
          )
        })}
      </section>
    )
  }

  // Vertical three-dot menu (⋮) near the Showroom page title: Global View / Cascade View
  const viewSwitcherMenu = (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setMenuOpen((open) => !open)}
        aria-label="Showroom view options"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Switch Showroom view"
        className="grid h-9 w-9 place-items-center rounded-full text-black/75 transition hover:bg-black/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
      >
        <MoreVertical size={19} aria-hidden="true" />
      </button>

      {menuOpen && (
        <div
          role="menu"
          aria-label="Showroom view mode"
          className="absolute left-0 top-full z-40 mt-1.5 min-w-[180px] overflow-hidden rounded-xl border-[1.5px] border-black bg-white py-1 shadow-xl"
        >
          {[
            ['global', 'Global View'],
            ['cascade', 'Cascade View'],
          ].map(([value, label]) => {
            const active = showroomMode === value
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => switchShowroomMode(value)}
                className={`flex min-h-10 w-full items-center justify-between gap-2 px-3.5 text-left text-[13px] font-bold transition ${
                  active ? 'bg-[#E9ECFF] text-[#0A13E6]' : 'text-black/80 hover:bg-black/[0.04]'
                }`}
              >
                <span>{label}</span>
                {active && <Check size={15} aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )

  return (
    <main className="sr-showroom-screen mx-auto -mt-5 md:-mt-7 max-w-[660px] space-y-2 pb-16 sm:space-y-2.5">
      <CompactPageHeader
        title="Showroom"
        status={viewSwitcherMenu}
        searchId="showroom-search"
        searchValue={search}
        onSearchChange={setSearch}
        onSearchSubmit={(term) => setServerSearch(normalizeUsername(term).trim())}
        searchLabel={isCascadeDirectory ? 'Search Showroom creators' : 'Search Showroom posts and creators'}
        searchPlaceholder={isCascadeDirectory ? 'Search creators…' : 'Search Showroom…'}
        fixed
        innerClassName="mx-auto max-w-[660px]"
      />

      {isMiniShowroom && (
        <MiniShowroomHeader
          creator={creatorProfile}
          username={miniCreatorUsername}
          postCount={listIds.length}
          onBack={backToCascade}
        />
      )}

      {!isCascadeDirectory && view === 'top12' && (
        <p role="status" className="px-1 text-xs font-semibold text-amber-800">
          Top 12 is reserved for Gold and Diamond Niche Cards, ranked by verified completed jobs and Orbit activity. No paid placements.
        </p>
      )}

      {!isCascadeDirectory && (
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-1">
          <nav className="ct-filter-tabs min-w-0 w-full basis-full sm:w-auto sm:basis-auto flex-1 overflow-x-auto no-scrollbar gap-3 border-b-0 px-0" aria-label="Showroom discovery views">
            {[
              ['for_you', 'For You'],
              ['top12', '🏆 Top 12 · Gold+'],
              ['trending', 'Trending'],
              ['new', 'New & Rising'],
              ['near', 'Near You'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setView(value)}
                aria-pressed={view === value}
                className="ct-filter-tab min-h-9 whitespace-nowrap shrink-0 text-[11px]"
              >
                {label}
              </button>
            ))}
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              aria-label="Showroom category"
              className="ct-filter-select max-w-[140px] shrink-0 text-[11px]"
            >
              <option value="">All categories</option>
              {categories.map((option) => (
                <option key={option.id} value={option.name}>
                  {option.name}
                </option>
              ))}
            </select>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => openReels(null)}
              aria-label="Watch Talent Showcase Reels"
              title="Watch Reels"
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-black/20 bg-white px-3.5 text-[12px] font-bold text-black transition hover:bg-black hover:text-white active:scale-95"
            >
              <Clapperboard size={15} aria-hidden="true" />
              <span>Reels</span>
            </button>

            {user?.id && (
              <button
                type="button"
                onClick={() => setShowAdd(true)}
                aria-label="Add to Showroom"
                title="Add to Showroom"
                className="inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0A13E6] px-3.5 text-[12px] font-bold text-white border-[1.5px] border-black shadow-sm hover:bg-black transition active:scale-95"
              >
                <Plus size={15} aria-hidden="true" />
                <span>Post</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!isCascadeDirectory && !loading && view!=='top12' && (
        <>
          <ContextualMatchesRail surface="showroom" />
          <PremiumDiscoveryStrip surface="showroom" search={serverSearch} />
        </>
      )}

      {!isCascadeDirectory && !loading && view!=='top12' && !category && homePosts.length > 0 && (
        <section aria-label="Home talent showcases" className="space-y-2 px-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-black tracking-tight text-black/80">Talented showcases</h2>
            <Link to="/home" className="text-[11px] font-bold text-[#0A13E6] hover:underline">
              See all on Home
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {homePosts.slice(0, 6).map((post) => {
              const cover = post.niche_cover || post.media
              const isVideo = cover?.type === 'video'
              const mediaUrl = cover?.url || ''
              const thumb = isVideo
                ? cldVideoPoster(mediaUrl, { w: 420, h: 420 })
                : cldImage(mediaUrl, { w: 420, h: 420, crop: 'fill' }) || mediaUrl
              const videoSrc = isVideo ? cldVideo(mediaUrl) || mediaUrl : ''
              const mediaCount = Array.isArray(post.post_media) ? post.post_media.length : 0
              const uname = String(post.username || '').replace(/^[@^]+/, '')
              return (
                <article
                  key={post.id}
                  className="group relative aspect-square overflow-hidden rounded-xl border border-black/10 bg-[#14192A]"
                >
                  <button
                    type="button"
                    onClick={() => setActiveHomePost(post)}
                    aria-label={`Open ${post.display_niche_title || 'showcase'} by ${post.real_name}`}
                    className="block h-full w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
                  >
                    {isVideo ? (
                      <HomeVideoCover
                        src={videoSrc}
                        poster={thumb || undefined}
                        alt={post.display_niche_title || post.real_name}
                        previewSeconds={HOME_VIDEO_PREVIEW_SECONDS}
                        active={!activeHomePost && !modalOpen && !reelsOpen}
                        className="h-full w-full object-cover"
                      />
                    ) : thumb ? (
                      <img
                        src={thumb}
                        alt={post.display_niche_title || post.real_name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => { e.currentTarget.style.display = 'none' }}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#182042] text-xs font-semibold text-white/60">
                        Showcase
                      </div>
                    )}
                    {isVideo && (
                      <span className="pointer-events-none absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white">
                        <Play size={12} fill="currentColor" className="translate-x-[1px]" />
                      </span>
                    )}
                    {mediaCount > 1 && (
                      <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white">
                        <Layers size={10} aria-hidden="true" />
                        {mediaCount}
                      </span>
                    )}
                  </button>
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2.5 pb-2 pt-8">
                    <p className="truncate text-[11px] font-bold text-[#B5BDFF]">
                      {post.display_niche_title}
                    </p>
                    <p className="truncate text-[12px] font-bold text-white">{post.real_name}</p>
                    {uname && (
                      <Link
                        to={`/profile/${encodeURIComponent(uname)}`}
                        className="pointer-events-auto inline-block truncate text-[10.5px] italic text-white/90 hover:underline"
                      >
                        ^{uname}
                      </Link>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      {body}

      {activeHomePost && (
        <HomeMediaViewer
          item={activeHomePost}
          currentUserId={user?.id || null}
          onDelete={async (post) => {
            const rawId = post.raw_id || String(post.id || '').replace(/^home:/, '')
            await api.deleteHomePost(rawId)
            setHomePosts((prev) => prev.filter((item) => item.id !== post.id))
            notify('Home post deleted.')
          }}
          onClose={() => setActiveHomePost(null)}
        />
      )}

      {!isCascadeDirectory && !loading && seq.length > 0 && (hasMoreApi || (!isMiniShowroom && filteredIds.length >= 2)) && (
        <div ref={loadMoreRef} className="py-3 text-center">
          {loadingMore ? (
            <p className="sr-feed-loading" role="status">
              Loading more posts…
            </p>
          ) : (
            <span className="sr-only">Scroll for more Showroom posts</span>
          )}
        </div>
      )}

      {likersHat && <ShowroomLikersDialog key={likersHat.id} post={likersHat} onClose={() => setLikersHat(null)} />}
      <ShowroomReportDialog
        hat={reportHat}
        onClose={() => setReportHat(null)}
        onReported={(message) => {
          setReportHat(null)
          notify(message)
        }}
      />

      {user?.id && (
        <AddShowroomMedia
          open={showAdd}
          onClose={() => setShowAdd(false)}
          onAdded={(result) => {
            if (result?.message) notify(result.message)
            refreshFeed()
          }}
        />
      )}

      <ShowroomReels
        open={reelsOpen && !modalOpen && !isCascadeDirectory}
        items={reelItems}
        initialPostId={reelsStartId}
        muted={muted}
        onMutedChange={setMuted}
        onClose={closeReels}
        onLike={toggleLike}
        onShare={handleShare}
        onView={openDetailFromReels}
        onReport={user?.id ? (item) => { if (item.user_id !== user.id) setReportHat(item) } : undefined}
        onLoadMore={loadMore}
        hasMore={hasMoreApi}
        loadingMore={loadingMore}
      />

      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed left-1/2 -translate-x-1/2 z-[70] bottom-[calc(76px+env(safe-area-inset-bottom,0px))] md:bottom-8"
      >
        {toast && (
          <div className="max-w-[calc(100vw-2rem)] break-words rounded-2xl bg-black text-center text-white text-[13px] font-semibold px-4 py-2.5 shadow-lg animate-slide-up">
            {toast}
          </div>
        )}
      </div>

      {modalOpen && (
        <ShowroomDetailModal
          hat={activeHat}
          status={modalStatus}
          related={related}
          muted={muted}
          onMutedChange={setMuted}
          onClose={closeDetail}
          onSelect={selectRelated}
          onLike={toggleLike}
          onSave={handleSave}
          onSecondMedia={handleSecondMedia}
          onShowLikes={user?.id && activeHat?.user_id === user.id ? setLikersHat : undefined}
          onShare={handleShare}
          onReport={user?.id && activeHat?.user_id !== user.id ? setReportHat : undefined}
          onDelete={user?.id && activeHat?.user_id === user.id ? removeOwnPost : undefined}
          onRetry={() => setRetryTick((t) => t + 1)}
          onNotify={notify}
        />
      )}
    </main>
  )
}
