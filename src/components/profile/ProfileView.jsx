// Path: src/components/profile/ProfileView.jsx
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {useAuth} from '../../context/AuthContext.jsx'
import { publicTalentCard } from '../../../shared/talentCard.js'
import { talentGroups, talentPortfolio, resolveTalent } from '../../lib/talentCard.js'
import { api } from '../../lib/api.js'
import AssociatesSection from './AssociatesSection.jsx'
import { isBusinessIdentity } from '../../lib/profile.js'
import ProfileHeader from './ProfileHeader.jsx'
import ReputationCard from './ReputationCard.jsx'
import WorkPass from '../WorkPass.jsx'
import PortfolioSection from './PortfolioSection.jsx'
import ActiveHatsSection from './ActiveHatsSection.jsx'
import ProfileScore from './ProfileScore.jsx'
import ProfileCompletenessCard from './ProfileCompletenessCard.jsx'
import ProfileSkeleton from './ProfileSkeleton.jsx'
import HomeVideoCover from '../HomeVideoCover.jsx'
import HomeMediaViewer from '../HomeMediaViewer.jsx'
import { Layers, Play, SlidersHorizontal } from 'lucide-react'
import { cldImage, cldVideo, cldVideoPoster } from '../../lib/cloudinary.js'
import { HOME_VIDEO_PREVIEW_SECONDS } from '../../../shared/homePost.js'
import { collapseEngagementTypes } from '../../../shared/homeSubscriber.js'

const ABOUT_PREVIEW_LEN = 220

function AboutSection({ bio }) {
  const [expanded, setExpanded] = useState(false)
  if (!bio) return null
  const isLong = bio.length > ABOUT_PREVIEW_LEN
  const shown = expanded || !isLong ? bio : `${bio.slice(0, ABOUT_PREVIEW_LEN).trimEnd()}…`
  return (
    <section aria-labelledby="about-heading" className="space-y-2">
      <h2 id="about-heading" className="text-[15px] font-bold tracking-tight">
        About
      </h2>
      <p className="text-[13px] text-black/70 leading-relaxed whitespace-pre-wrap break-words">{shown}</p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-[12px] font-semibold text-[#0A13E6] hover:underline"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </section>
  )
}

function ChipListSection({ id, title, items }) {
  if (!items?.length) return null
  return (
    <section aria-labelledby={id} className="space-y-2.5">
      <h2 id={id} className="text-[15px] font-bold tracking-tight">
        {title}
      </h2>
      <div className="flex flex-wrap gap-2">
        {items.map((s) => (
          <span key={s} className="text-[12px] font-semibold px-3 py-1.5 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10">
            {s}
          </span>
        ))}
      </div>
    </section>
  )
}

function SectionNav({ tabs, activeTab, onSelect }) {
  function handleKeyDown(event, index) {
    const nextIndex = event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length
        : event.key === 'Home' ? 0
          : event.key === 'End' ? tabs.length - 1 : null
    if (nextIndex == null) return
    event.preventDefault()
    onSelect(tabs[nextIndex].id)
    document.getElementById(`profile-${tabs[nextIndex].id}-tab`)?.focus()
  }

  return (
    <nav
      aria-label="Profile sections"
      className="flex gap-5 overflow-x-auto border-b-[1.5px] border-black/10 -mx-1 px-1"
      role="tablist"
    >
      {tabs.map(({ id, label }, index) => (
        <button
          key={id}
          id={`profile-${id}-tab`}
          type="button"
          role="tab"
          aria-selected={activeTab === id}
          aria-controls={`profile-${id}-panel`}
          tabIndex={activeTab === id ? 0 : -1}
          onClick={() => onSelect(id)}
          onKeyDown={(event) => handleKeyDown(event, index)}
          className={`text-[13px] font-bold whitespace-nowrap border-b-2 pb-2 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0A13E6] ${activeTab === id ? 'text-[#0A13E6] border-[#0A13E6]' : 'text-black/50 border-transparent hover:text-black'}`}
        >
          {label}
        </button>
      ))}
    </nav>
  )
}

export default function ProfileView({
  status = 'ready', // 'loading' | 'not-found' | 'ready'
  isOwner,
  profileUser,
  portfolio = [],
  gallery = [],
  reputation = null,
  rankings = null,
  hats = { talent: [], client: [] },
  isVerified = false,
  businessVerified = false,
  rating = 0,
  ratedHatsCount = 0,
  orbit = null,
  performance = null,
  employment = null,
  homePosts = [],
  niches = [],
  onNichesUpdated,
  onEditClick,
}) {
  const {user:viewer}=useAuth()
  const [activeTab, setActiveTab] = useState(() => new URLSearchParams(window.location.search).get('tab')==='associates'?'associates':'portfolio')
  const [social, setSocial] = useState(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const [shareStatus, setShareStatus] = useState('')
  const [profileHomePosts, setProfileHomePosts] = useState(homePosts)
  const [activeHomePost, setActiveHomePost] = useState(null)
  const [expandedNicheEng, setExpandedNicheEng] = useState(() => new Set())

  useEffect(() => {
    setProfileHomePosts(Array.isArray(homePosts) ? homePosts : [])
  }, [homePosts])

  useEffect(() => {
    if (!isOwner) return undefined
    const onUpdated = () => onNichesUpdated?.()
    window.addEventListener('chombutar:home-cards-updated', onUpdated)
    return () => window.removeEventListener('chombutar:home-cards-updated', onUpdated)
  }, [isOwner, onNichesUpdated])

  const handleDeleteHomePost = async (post) => {
    const rawId = post.raw_id || String(post.id || '').replace(/^home:/, '')
    await api.deleteHomePost(rawId)
    setProfileHomePosts((prev) => prev.filter((item) => item.id !== post.id))
  }
  useEffect(() => {
    if(!profileUser?.username)return undefined
    let active=true
    setSocial(null)
    api.getAssociates(profileUser.username).then(data=>{if(active)setSocial(data)}).catch(()=>{})
    return()=>{active=false}
  },[profileUser?.username])
  const refreshSocial = () => api.getAssociates(profileUser.username).then(setSocial)

  if (status === 'loading') return <ProfileSkeleton />

  if (status === 'not-found') {
    return (
      <div className="max-w-[480px] mx-auto text-center py-16 space-y-2">
        <h1 className="text-[17px] font-bold">Profile unavailable</h1>
        <p className="text-[13px] text-black/50">This profile may have been removed or the link may be incorrect.</p>
      </div>
    )
  }

  const isBusiness = isBusinessIdentity(profileUser.role)
  const card = publicTalentCard(profileUser.talentCard)
  const groups = talentGroups(hats.talent, card.mainTalent)
  const selectedTalent = resolveTalent(searchParams.get('talent'), groups)
  const shownPortfolio = talentPortfolio(portfolio, hats.talent, selectedTalent, card.featuredMedia)
  // Approved Showroom media and public Hat photos/videos share the Gallery tab.
  const galleryItems = [...gallery, ...portfolio].filter(item => item?.url && ['image','video'].includes(item.type))
    .filter((item, index, items) => items.findIndex(other => other.url === item.url) === index)
  function selectTalent(name) {
    setShareStatus('')
    const next = new URLSearchParams(searchParams)
    if (name) next.set('talent', name); else next.delete('talent')
    next.delete('tab')
    setSearchParams(next)
    setActiveTab('portfolio')
  }
  async function shareTalent() {
    const url = new URL(`/profile/${encodeURIComponent(profileUser.username)}`, window.location.origin)
    if (selectedTalent) url.searchParams.set('talent', selectedTalent)
    try { await navigator.clipboard.writeText(url.href); setShareStatus('Link copied') }
    catch { setShareStatus(url.href) }
  }
  const skillsCount = profileUser.skills?.length || 0
  const industryCount = profileUser.industry?.length || 0

  const tabs = [
    { id: 'portfolio', label: 'Portfolio' },
    { id: 'work-pass', label: 'Work pass' },
    { id: 'associates', label: 'Associates' },
    { id: 'gallery', label: 'Gallery' },
    { id: 'hats', label: 'Hats' },
    { id: 'reviews', label: 'Reviews' },
  ]
  const selectedTab = tabs.some(({ id }) => id === activeTab) ? activeTab : tabs[0].id

  function showHats() {
    setActiveTab('hats')
    document.getElementById('profile-hats-tab')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="max-w-[720px] mx-auto space-y-6 pb-8">
      <ProfileHeader
        user={profileUser}
        isOwner={isOwner}
        isVerified={isVerified}
        businessVerified={businessVerified}
        hasTalentHats={hats.talent.length > 0}
        hasClientHats={hats.client.length > 0}
        onEditClick={onEditClick}
        onShowHats={showHats}
        orbit={orbit}
      />

      <section aria-label="Profile hubs" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <Link
          to="/rankings"
          className="flex items-center justify-between rounded-2xl border border-black/10 bg-white px-4 py-3 text-left transition hover:border-[#0A13E6]"
        >
          <div>
            <p className="text-[13px] font-black text-black">My Rankings</p>
            <p className="text-[11px] text-black/55">Standing, score &amp; ratings</p>
          </div>
          <span className="text-[13px] font-black text-[#0A13E6]">
            {orbit?.total_score ?? orbit?.score ?? 'View'}
          </span>
        </Link>
        <Link
          to={isOwner ? '/vault' : `/vault/${encodeURIComponent(profileUser.username)}`}
          className="flex items-center justify-between rounded-2xl border border-black/10 bg-white px-4 py-3 text-left transition hover:border-[#0A13E6]"
        >
          <div>
            <p className="text-[13px] font-black text-black">My Vault</p>
            <p className="text-[11px] text-black/55">Trophies &amp; achievements</p>
          </div>
          <span className="text-[12px] font-bold text-[#0A13E6]">Open →</span>
        </Link>
        <Link
          to={`/work-pass/${encodeURIComponent(profileUser.username)}`}
          className="flex items-center justify-between rounded-2xl border border-black/10 bg-white px-4 py-3 text-left transition hover:border-[#0A13E6]"
        >
          <div>
            <p className="text-[13px] font-black text-black">Niche Card</p>
            <p className="text-[11px] text-black/55">Portable identity card</p>
          </div>
          <span className="text-[12px] font-bold text-[#0A13E6]">Open →</span>
        </Link>
      </section>

      <SectionNav tabs={tabs} activeTab={selectedTab} onSelect={setActiveTab} />

      {tabs.map(({ id }) => (
        <div
          key={id}
          id={`profile-${id}-panel`}
          role="tabpanel"
          aria-labelledby={`profile-${id}-tab`}
          tabIndex={id === selectedTab ? 0 : -1}
          hidden={id !== selectedTab}
        >
          {id === selectedTab && id === 'portfolio' && (
            shownPortfolio.length || isOwner ? <PortfolioSection key={selectedTalent || 'all'} items={shownPortfolio} isOwner={isOwner} />
              : <p className="text-[12px] text-black/40 font-medium">No portfolio items yet.</p>
          )}
          {id === selectedTab && id === 'work-pass' && profileUser?.username && (
            <WorkPass username={profileUser.username} compact />
          )}
          {id === selectedTab && id === 'gallery' && (
            galleryItems.length || isOwner
              ? <PortfolioSection title="Gallery" items={galleryItems} isOwner={isOwner}
                  emptyMessage="Add pictures or videos to your Hats or publish approved media in Showroom."
                  addLink="/showroom" addLabel="Open Showroom" />
              : <p className="text-[12px] text-black/50">No public pictures or videos yet.</p>
          )}
          {id === selectedTab && id === 'hats' && (
            hats.talent.length || hats.client.length || isBusiness
              ? <ActiveHatsSection role={profileUser.role} talentHats={selectedTalent ? hats.talent.filter(h => h.category === selectedTalent) : hats.talent} clientHats={hats.client} />
              : <p className="text-[12px] text-black/40 font-medium">No active Hats yet.</p>
          )}
          {id === selectedTab && id === 'associates' && <AssociatesSection data={social} isOwner={isOwner} onRefresh={refreshSocial} />}
           {id === selectedTab && id === 'reviews' && <ReputationCard username={profileUser.username} subjectId={profileUser.id} isOwner={isOwner}/>}
        </div>
      ))}

      <ProfileScore orbit={orbit} reputation={reputation} profileUser={profileUser} rankings={rankings}/>
      {(niches?.length > 0 || isOwner) && (
        <section aria-label="Registered niches and engagement opportunities" className="space-y-3 rounded-2xl border border-black/10 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15px] font-black text-black">Niches &amp; Engagement Opportunities</h2>
            {isOwner && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('chombutar:open-home-card-manager'))}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-black/15 bg-white px-3 text-[12px] font-bold text-black/80 transition hover:border-black/40 hover:text-black"
              >
                <SlidersHorizontal size={12} aria-hidden="true" />
                Manage Home Card &amp; Niches
              </button>
            )}
          </div>
          {niches?.length > 0 ? (
            <ul className="divide-y divide-black/10">
              {niches.map((niche) => {
                const isVideo = niche.media?.type === 'video'
                const mediaUrl = niche.media?.url || ''
                const thumb = mediaUrl
                  ? isVideo
                    ? niche.media?.poster_url || cldVideoPoster(mediaUrl, { w: 160, h: 160 })
                    : cldImage(mediaUrl, { w: 160, h: 160, crop: 'fill' }) || mediaUrl
                  : ''
                const collapsed = collapseEngagementTypes(niche.engagement_types || [])
                const expanded = expandedNicheEng.has(niche.id)
                return (
                  <li key={niche.id} className="flex items-start gap-3 py-3 first:pt-1 last:pb-1">
                    <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-black/10 bg-[#14192A]">
                      {thumb ? (
                        <img src={thumb} alt={niche.display_title} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                      ) : (
                        <div className="grid h-full w-full place-items-center bg-[#0A13E6]/10 text-[13px] font-black text-[#0A13E6]">
                          {(niche.niche_title || 'T').slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      {isVideo && (
                        <span aria-hidden="true" className="absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full bg-black/60 text-white">
                          <Play size={8} fill="currentColor" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold text-black">
                        {niche.display_title}
                        {niche.is_trending && (
                          <span className="ml-2 text-[11px] font-semibold text-[#0A13E6]">Trending</span>
                        )}
                      </p>
                      {collapsed.primary && (
                        <p className="mt-0.5 text-[12px] text-black/60">
                          {collapsed.primary}
                          {collapsed.additionalCount > 0 && !expanded && (
                            <>
                              <span className="mx-1.5 text-black/30">·</span>
                              <button
                                type="button"
                                onClick={() => setExpandedNicheEng((prev) => new Set(prev).add(niche.id))}
                                className="font-semibold text-[#0A13E6] hover:underline"
                              >
                                +{collapsed.additionalCount} More
                              </button>
                            </>
                          )}
                          {collapsed.additionalCount > 0 && expanded && (
                            <span> · {collapsed.additional.join(' · ')}</span>
                          )}
                        </p>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-[12px] text-black/55">
              Choose a profile picture, cover photo, or cover video for your automatically generated Home Card, and optionally add one or more niches via Create.
            </p>
          )}
        </section>
      )}
      {performance&&<section aria-label="Platform performance" className="space-y-2 rounded-2xl border border-black/10 bg-white p-4">
        <h2 className="text-[15px] font-black">Performance records</h2>
        <div className="grid grid-cols-3 gap-2">
          {[
            ['Completed jobs',performance.completed_jobs],
            ['Successful hires',performance.successful_hires],
            ['Open disputes',performance.open_disputes],
          ].map(([label,value])=><div key={label} className="rounded-xl bg-[#F7F3EB] p-3">
            <p className="text-[19px] font-black text-[#0A13E6]">{value ?? 0}</p>
            <p className="text-[10px] font-semibold text-black/55">{label}</p>
          </div>)}
        </div>
        <p className="text-[11px] text-black/50">Figures cover this account's Hats and deals. Open disputes do not imply wrongdoing.</p>
      </section>}

      {isOwner && (
        <ProfileCompletenessCard
          role={profileUser.role}
          user={profileUser}
          skillsCount={skillsCount}
          industryCount={industryCount}
          portfolioCount={portfolio.length}
        />
      )}

      {profileUser.profileStatement
        ? <AboutSection bio={profileUser.profileStatement} />
        : <p className="rounded-xl bg-white p-4 text-[12px] text-black/55">
            {isOwner ? 'Add a professional profile statement in Edit profile.' : 'No professional statement published yet.'}
          </p>}

      {isBusiness ? (
        <ChipListSection id="industry-heading" title="Industry" items={profileUser.industry} />
      ) : (
        <ChipListSection id="skills-heading" title="Skills" items={profileUser.skills} />
      )}

      {!isBusiness && <section aria-label="Talent Card" className="space-y-3 rounded-2xl border border-black/10 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-bold">Talents & work</h2><button type="button" onClick={shareTalent} className="text-xs font-semibold text-[#0A13E6]">Copy talent link</button></div>
        <div className="flex flex-wrap gap-2">{card.workModes.map(mode => <span key={mode} className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800">Open to {mode}</span>)}</div>
        {card.availability !== 'not-specified' && <p className="text-sm">{{available:'Available now', busy:'Currently busy', 'not-looking':'Not looking for work'}[card.availability]} <span className="text-xs text-black/50">· Self-reported</span></p>}
        {employment?.employed&&<p className="text-xs font-semibold text-green-700">Employed via ChombuTar · agreement accepted by both parties</p>}
        {Number(employment?.confirmed_months)>0&&<p className="text-xs text-black/60">{employment.confirmed_months} salary periods confirmed received · amounts private</p>}
        {card.workModes.includes('Full-time') && <p className="text-xs text-black/60">Salary expectation: {card.salary.visibility === 'range' ? 'NGN ' + Number(card.salary.min).toLocaleString() + '–' + Number(card.salary.max).toLocaleString() + '/month' : card.salary.visibility === 'tier' ? card.salary.tier + ' level' : 'Private · ask me'}</p>}
        <div role="group" aria-label="Filter by talent" className="ct-filter-tabs">
          {['', ...groups].map(name => <button type="button" key={name} aria-pressed={selectedTalent === name} onClick={() => selectTalent(name)} className="ct-filter-tab text-xs">{name || 'All'}{name && name === card.mainTalent ? ' · Main' : ''}</button>)}
        </div>
        <p className="text-xs text-black/50">{selectedTalent ? 'Portfolio and Talent Hats for ' + selectedTalent : 'Featured portfolio · up to three selected works'}</p>
        {shareStatus && <p role="status" className="break-all text-xs text-blue-700">{shareStatus}</p>}
        {!isOwner&&['client','dual'].includes(viewer?.role)&&card.workModes.includes('Full-time')&&<Link className="inline-block rounded-xl bg-[#0A13E6] px-4 py-2 text-xs font-bold text-white" to={'/inbox?hire='+encodeURIComponent(profileUser.username)}>Hire full-time</Link>}
      </section>}
      {profileHomePosts.length > 0 && (
        <section aria-label="Home showcases" className="space-y-3">
          <h2 className="text-[15px] font-bold tracking-tight">Home showcases</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {profileHomePosts.map((post) => {
              const cover = post.niche_cover || post.media
              const isVideo = cover?.type === 'video'
              const mediaUrl = cover?.url || ''
              const thumb = isVideo
                ? cldVideoPoster(mediaUrl, { w: 480, h: 480 })
                : cldImage(mediaUrl, { w: 480, h: 480, crop: 'fill' }) || mediaUrl
              const videoSrc = isVideo ? cldVideo(mediaUrl) || mediaUrl : ''
              const mediaCount = Array.isArray(post.post_media) ? post.post_media.length : 0
              return (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => setActiveHomePost(post)}
                  aria-label={`Open ${post.display_niche_title || 'showcase'} by ${post.real_name}`}
                  className="group relative aspect-square overflow-hidden rounded-xl border border-black/10 bg-[#14192A] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
                >
                  {isVideo ? (
                    <HomeVideoCover
                      src={videoSrc}
                      poster={thumb || undefined}
                      alt={post.display_niche_title || post.real_name}
                      previewSeconds={HOME_VIDEO_PREVIEW_SECONDS}
                      active={!activeHomePost}
                      className="h-full w-full object-cover"
                    />
                  ) : thumb ? (
                    <img
                      src={thumb}
                      alt={post.display_niche_title || post.real_name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : null}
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
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2.5 pb-2 pt-8">
                    <p className="truncate text-[11px] font-bold text-[#B5BDFF]">
                      {post.display_niche_title}
                    </p>
                    <p className="truncate text-[12px] font-bold text-white">
                      {post.real_name}
                    </p>
                  </div>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {activeHomePost && (
        <HomeMediaViewer
          item={activeHomePost}
          currentUserId={viewer?.id || null}
          onDelete={isOwner ? handleDeleteHomePost : null}
          onClose={() => setActiveHomePost(null)}
        />
      )}

    </div>
  )
}
