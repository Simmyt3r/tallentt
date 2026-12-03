import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Pause, Play, ArrowUpRight } from 'lucide-react'
import { api } from '../lib/api.js'
import GuestActionGate from '../components/GuestActionGate.jsx'
import { CountLabel, formatGuestPrice } from './GuestDiscovery.jsx'
import '../styles/guest.css'

const MODES = ['showroom', 'bento', 'vibes']
const PANEL_NAMES = ['Showroom', 'Bento Feed', 'Hits & Vibes']
const CAPTIONS = [
  'Showroom — One fine work at a time.',
  'Bento Feed — Talent cards ranked by their latest Orbit.',
  'Hits & Vibes — New public work from Talent you can KeepUp with.',
]

function ResilientMediaImage({ src, alt, fallbackLabel }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div className="grid h-full w-full place-items-center bg-[#EFECE4] p-4 text-center">
        <span className="text-[13px] font-medium text-[#4B5563]">{fallbackLabel}</span>
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  )
}

function IntroMedia({ item }) {
  const media = item?.media?.find((m) => m?.url)
  if (!media) {
    return (
      <div className="grid h-full w-full place-items-center bg-gradient-to-br from-[#EFECE4] to-[#E3E7F7] p-5 text-center">
        <span className="text-[14px] font-semibold text-[#111827]/70">
          {item ? 'Media preview unavailable' : 'Discover what Talent can do.'}
        </span>
      </div>
    )
  }
  if (media.type === 'image') {
    return (
      <ResilientMediaImage
        src={media.url}
        alt={media.caption || item.hat_title || 'Talent work'}
        fallbackLabel={item.hat_title || 'Talent work'}
      />
    )
  }
  if (media.type === 'video') {
    return (
      <video
        className="h-full w-full bg-black object-contain"
        controls
        playsInline
        preload="metadata"
        src={media.url}
      />
    )
  }
  return (
    <div className="grid h-full w-full place-items-center bg-[#111827] p-4 text-[14px] font-semibold text-white">
      Listen to this Talent
    </div>
  )
}

function LandingPanel({ mode, data, loading, onKeepUp }) {
  const hats = data.showroom || []
  const bento = data.bento || []
  const vibes = data.vibes || []

  if (loading && !hats.length && !bento.length && !vibes.length) {
    return (
      <div className="grid h-full place-items-center rounded-[16px] bg-white/85 p-6 text-center text-[13px] font-medium text-[#4B5563]">
        Loading live previews from ChombuTar…
      </div>
    )
  }

  if (mode === 'showroom') {
    const item = hats[0]
    return (
      <div className="ct-showcase-card mx-auto flex h-full max-w-[660px] flex-col overflow-hidden rounded-[18px] bg-white">
        <div className="h-[58%] overflow-hidden bg-[#EFECE4]">
          <IntroMedia item={item} />
        </div>
        <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
          {item ? (
            <>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <p className="truncate text-[14px] font-bold text-[#111827]">
                    {item.owner_full_name || item.username}
                  </p>
                  <span className="shrink-0 text-[12px] font-semibold text-[#0A13E6]">Trending</span>
                </div>
                <p className="truncate text-[14px] font-semibold text-[#374151]">
                  {item.hat_title} · {item.category}
                </p>
                <p className="truncate text-[14px] font-extrabold tabular-nums text-[#111827]">
                  {formatGuestPrice(item)}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/10 pt-2.5">
                <div className="flex flex-wrap items-center gap-2.5 text-[12px] font-medium tabular-nums text-[#4B5563]">
                  <CountLabel label="Orbit" value={item.orbit_score} />
                  <span aria-hidden="true">·</span>
                  <CountLabel label="KeepUp" value={item.keepup_count} />
                </div>
                <Link
                  to={'/talent/' + encodeURIComponent(item.id)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[13px] font-bold text-[#0A13E6] hover:underline"
                >
                  View this Hat <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </>
          ) : (
            <div className="my-auto">
              <p className="text-[17px] font-bold text-[#111827]">A home for fine work</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#4B5563]">
                Approved Showroom media appears here when Talent publish.
              </p>
            </div>
          )}
        </div>
      </div>
    )
  }

  if (mode === 'bento') {
    return (
      <div className="ct-bento-grid mx-auto grid h-full max-w-[730px] grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2 sm:gap-4">
        {bento.length ? (
          bento.slice(0, 4).map((item, i) => (
            <article key={item.id} className="ct-bento-card flex min-w-0 flex-col overflow-hidden rounded-[16px] bg-white">
              <div className="h-[135px] shrink-0 overflow-hidden bg-[#EFECE4]">
                <IntroMedia item={item} />
              </div>
              <div className="flex flex-1 flex-col justify-between p-3.5">
                <div>
                  <p className="text-[11px] font-semibold tabular-nums text-[#4B5563]">
                    <span className="font-bold text-[#0A13E6]">#{i + 1}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Orbit {item.orbit_score ?? '—'}</span>
                    <span aria-hidden="true"> · </span>
                    <CountLabel label="KeepUp" value={item.keepup_count} />
                  </p>
                  <Link
                    to={'/profile/' + encodeURIComponent(item.username)}
                    className="mt-1 block truncate text-[14px] font-bold text-[#111827] hover:text-[#0A13E6]"
                  >
                    {item.owner_full_name || item.username}
                  </Link>
                  <p className="truncate text-[12px] text-[#4B5563]">{item.hat_title}</p>
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="truncate text-[12px] font-bold tabular-nums text-[#111827]">
                    {formatGuestPrice(item)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onKeepUp({
                        intent: 'keepup',
                        username: item.username,
                        name: item.owner_full_name || item.username,
                        hat: item.id,
                      })
                    }
                    className="min-h-8 shrink-0 whitespace-nowrap rounded-full bg-[#E8B447] px-3 text-[11px] font-extrabold text-[#111827] transition-colors hover:bg-[#F1C86B]"
                  >
                    + KeepUp
                  </button>
                </div>
              </div>
            </article>
          ))
        ) : (
          <div className="col-span-full grid h-full place-items-center rounded-[16px] border border-black/10 bg-white/90 p-7 text-center text-[13px] text-[#4B5563]">
            Published Bento cards will appear here as Talent join.
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="ct-vibes-feed mx-auto h-full max-w-[660px] space-y-3 overflow-y-auto rounded-[18px] bg-white/95 p-3 sm:p-4">
      {vibes.length ? (
        vibes.slice(0, 3).map((post) => {
          const media = (Array.isArray(post.media) ? post.media : [])
            .filter((item) => item?.url && ['image', 'video'].includes(item.type))
            .slice(0, 2)
          return (
            <article key={post.id} className="overflow-hidden rounded-[16px] border border-black/10 bg-white">
              <div className="flex items-center justify-between gap-2 px-4 pt-3">
                <Link
                  to={'/profile/' + encodeURIComponent(post.username)}
                  className="truncate text-[13px] font-bold text-[#0A13E6] hover:underline"
                >
                  {post.owner_full_name || post.username}
                </Link>
                <span className="shrink-0 text-[11px] tabular-nums text-[#4B5563]">
                  {new Date(post.created_at).toLocaleDateString('en-NG')}
                </span>
              </div>
              {media.length > 0 && (
                <div className={'ct-landing-vibe-media mt-3 grid gap-1 ' + (media.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
                  {media.map((item, index) =>
                    item.type === 'video' ? (
                      <video
                        key={index}
                        className="h-full w-full bg-black object-contain"
                        src={item.url}
                        controls
                        playsInline
                        preload="metadata"
                        aria-label={'Video by ' + (post.owner_full_name || post.username)}
                      />
                    ) : (
                      <img
                        key={index}
                        className="h-full w-full object-cover"
                        src={item.url}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        alt={'Published image ' + (index + 1) + ' by ' + (post.owner_full_name || post.username)}
                      />
                    ),
                  )}
                </div>
              )}
              {post.body && (
                <p className="mt-3 line-clamp-2 break-words px-4 text-[13px] leading-relaxed text-[#374151]">
                  {post.body}
                </p>
              )}
              <p className="px-4 pb-3 pt-2.5 text-[11px] font-medium tabular-nums text-[#4B5563]">
                {post.likes ?? 0} likes · {post.comments ?? 0} comments
              </p>
            </article>
          )
        })
      ) : (
        <div className="grid h-full place-items-center rounded-[14px] border border-black/10 bg-white p-6 text-center text-[13px] text-[#4B5563]">
          Public Talent updates will appear here when shared.
        </div>
      )}
    </div>
  )
}

export default function Landing() {
  const [active, setActive] = useState(0)
  const [previous, setPrevious] = useState(null)
  const [paused, setPaused] = useState(false)
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState({ showroom: [], bento: [], vibes: [] })
  const [gate, setGate] = useState(null)
  const transition = useRef(null)

  const move = useCallback((next) => {
    setActive((now) => {
      const target = (next + MODES.length) % MODES.length
      if (now === target) return now
      setPrevious(now)
      return target
    })
  }, [])

  useEffect(() => {
    if (previous === null) return undefined
    clearTimeout(transition.current)
    transition.current = setTimeout(() => setPrevious(null), 550)
    return () => clearTimeout(transition.current)
  }, [previous, active])

  useEffect(() => {
    if (paused) return undefined
    const timer = setInterval(() => move(active + 1), 6000)
    return () => clearInterval(timer)
  }, [active, paused, move])

  useEffect(() => {
    let cancelled = false
    Promise.allSettled(MODES.map((mode) => api.getGuestDiscovery({ mode }))).then((results) => {
      if (cancelled) return
      const values = {}
      MODES.forEach((mode, i) => {
        values[mode] =
          results[i].status === 'fulfilled'
            ? mode === 'vibes'
              ? results[i].value.posts || []
              : results[i].value.hats || []
            : []
      })
      setData(values)
      setLoading(false)
    })
    return () => {
      cancelled = true
      clearTimeout(transition.current)
    }
  }, [])

  return (
    <div className="ct-landing min-h-screen">
      {/* Top Bar: 3 zones — Wordmark | 4 single-line links | 1 action */}
      <header className="ct-landing-topbar sticky top-0 z-30">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-8 px-4 sm:px-6">
          <Link to="/" aria-label="ChombuTar home" className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
            <img
              src="/logo.png"
              alt=""
              className="ct-landing-brand-logo h-9 w-9 rounded-full object-cover"
            />
            <span className="ct-display-font text-[18px] font-extrabold tracking-tight text-[#111827]">
              Chombu<span className="text-[#0A13E6]">Tar</span>
            </span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-6 md:flex">
            <Link
              to="/showroom"
              className="shrink-0 whitespace-nowrap text-[14px] font-medium text-[#374151] underline-offset-4 transition-colors hover:text-[#0A13E6] hover:underline"
            >
              Showroom
            </Link>
            <Link
              to="/bento"
              className="shrink-0 whitespace-nowrap text-[14px] font-medium text-[#374151] underline-offset-4 transition-colors hover:text-[#0A13E6] hover:underline"
            >
              Bento Feed
            </Link>
            <Link
              to="/vibes"
              className="shrink-0 whitespace-nowrap text-[14px] font-medium text-[#374151] underline-offset-4 transition-colors hover:text-[#0A13E6] hover:underline"
            >
              Hits &amp; Vibes
            </Link>
            <a
              href="#how-it-works"
              className="shrink-0 whitespace-nowrap text-[14px] font-medium text-[#374151] underline-offset-4 transition-colors hover:text-[#0A13E6] hover:underline"
            >
              How It Works
            </a>
          </nav>

          <div className="flex shrink-0 items-center">
            <Link
              to="/auth"
              className="inline-flex min-h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-[#0A13E6]/25 bg-white px-5 py-2 text-[13px] font-bold text-[#0A13E6] transition-colors hover:border-[#0A13E6] hover:bg-[#0A13E6] hover:text-white"
            >
              Sign In
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-4 pb-20 pt-10 sm:px-6 lg:pt-14">
        {/* Hero Split: Proposition on Left + Live Database Discovery Stage on Right */}
        <section
          aria-label="What Chombotar is"
          className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12 lg:gap-10"
        >
          <div className="flex flex-col justify-center lg:col-span-5">
            <p className="ct-hero-eyebrow">Across Nigeria · Talent &amp; Escrow Marketplace</p>
            <h1 className="ct-hero-title mt-3">
              What is <span>Chombotar?</span>
            </h1>
            <p className="ct-hero-copy mt-5 max-w-[46ch]">
              A platform where Talents are showcased, discovered, kept up with, sponsored, hired and collaborated with — backed by milestone escrow protection and verified Work Pass records.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                to="/showroom"
                className="ct-enter-button inline-flex min-h-[52px] shrink-0 items-center justify-center gap-2.5 whitespace-nowrap rounded-full px-7 text-[15px] font-bold"
              >
                Enter Showroom <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <Link
                to="/auth?mode=signup"
                className="ct-auth-link inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2 text-[14px] font-bold underline"
              >
                Sign Up / Log In
              </Link>
            </div>

            <p className="mt-6 text-[13px] font-medium text-[#4B5563]">
              Public moderated previews
              <span aria-hidden="true"> · </span>
              Two-stage QR escrow
              <span aria-hidden="true"> · </span>
              Verified Work Pass
            </p>
          </div>

          {/* Live Database Stage */}
          <div className="lg:col-span-7">
            <div className="ct-landing-stage-shell flex h-full flex-col overflow-hidden rounded-[24px] p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Discovery feed modes"
                  className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-[#F5F3EF] p-1"
                >
                  {MODES.map((mode, i) => (
                    <button
                      key={mode}
                      type="button"
                      aria-label={'Show ' + PANEL_NAMES[i]}
                      aria-pressed={active === i}
                      onClick={() => move(i)}
                      className={
                        'min-h-9 shrink-0 whitespace-nowrap rounded-full px-3 text-[12px] font-bold transition-colors ' +
                        (active === i
                          ? 'bg-[#0A13E6] text-white'
                          : 'text-[#374151] hover:text-[#111827]')
                      }
                    >
                      {PANEL_NAMES[i]}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="ct-stage-index mr-1.5">0{active + 1} / 03</span>
                  <button
                    type="button"
                    aria-label="Previous panel"
                    className="ct-guest-stage-control"
                    onClick={() => move(active - 1)}
                  >
                    <ArrowLeft size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={paused ? 'Play panels' : 'Pause panels'}
                    aria-pressed={paused}
                    className="ct-guest-stage-control"
                    onClick={() => setPaused((p) => !p)}
                  >
                    {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
                  </button>
                  <button
                    type="button"
                    aria-label="Next panel"
                    className="ct-guest-stage-control"
                    onClick={() => move(active + 1)}
                  >
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="ct-guest-stage relative h-[410px] overflow-hidden p-3 sm:h-[440px] sm:p-4" aria-live="off">
                {previous !== null && (
                  <div key={'old-' + previous} aria-hidden="true" className="ct-guest-slide ct-guest-slide-out p-3 sm:p-4">
                    <LandingPanel mode={MODES[previous]} data={data} loading={loading} onKeepUp={setGate} />
                  </div>
                )}
                <div key={'new-' + active} className={'ct-guest-slide p-3 sm:p-4 ' + (previous !== null ? 'ct-guest-slide-in' : '')}>
                  <LandingPanel mode={MODES[active]} data={data} loading={loading} onKeepUp={setGate} />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1">
                <p className="ct-panel-caption text-[12px] font-medium">{CAPTIONS[active]}</p>
                <Link
                  to={active === 0 ? '/showroom' : active === 1 ? '/bento' : '/vibes'}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12px] font-bold text-[#0A13E6] hover:underline"
                >
                  Open full view <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Asymmetric Capabilities Bento (No static/fake media) */}
        <section id="how-it-works" aria-label="How ChombuTar works" className="mt-16 border-t border-black/10 pt-12 lg:mt-20 lg:pt-14">
          <div className="max-w-[640px]">
            <p className="text-[13px] font-semibold text-[#0A13E6]">Built for real work</p>
            <h2 className="mt-2 text-[26px] font-extrabold tracking-tight text-[#111827] sm:text-[34px]" style={{ textWrap: 'balance' }}>
              Discovery, escrow protection, and portable proof in one place
            </h2>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-12">
            <article className="flex flex-col justify-between rounded-[20px] border border-black/10 bg-white p-6 sm:p-7 lg:col-span-7">
              <div>
                <h3 className="text-[19px] font-bold tracking-tight text-[#111827]">
                  01. Showroom &amp; Bento Discovery
                </h3>
                <p className="mt-2.5 max-w-[54ch] text-[14px] leading-relaxed text-[#4B5563]">
                  Talent publish Hats with verified portfolio media, availability days, and clear fixed or negotiable pricing. Clients browse Showroom and Bento rankings freely before creating an account.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-black/10 pt-4">
                <span className="text-[13px] font-medium text-[#4B5563]">Showroom reels · Bento cards · Category filters</span>
                <Link
                  to="/bento"
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-bold text-[#0A13E6] hover:underline"
                >
                  Browse Bento cards <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </article>

            <article className="flex flex-col justify-between rounded-[20px] border border-black/10 bg-[#F5F3EF] p-6 sm:p-7 lg:col-span-5">
              <div>
                <h3 className="text-[19px] font-bold tracking-tight text-[#111827]">
                  02. Two-Stage QR &amp; Milestone Escrow
                </h3>
                <p className="mt-2.5 text-[14px] leading-relaxed text-[#4B5563]">
                  Agreed deal amounts are funded into an NGN wallet escrow before work begins. Releases follow verified start and delivery checkpoints, with structured dispute review when needed.
                </p>
              </div>
              <p className="mt-6 border-t border-black/10 pt-4 text-[13px] font-medium text-[#111827]">
                Negotiation thread · Deal agreement · Checkpoint release
              </p>
            </article>

            <article className="flex flex-col justify-between rounded-[20px] border border-black/10 bg-[#F5F3EF] p-6 sm:p-7 lg:col-span-5">
              <div>
                <h3 className="text-[19px] font-bold tracking-tight text-[#111827]">
                  03. Work Pass &amp; Orbit Reputation
                </h3>
                <p className="mt-2.5 text-[14px] leading-relaxed text-[#4B5563]">
                  Every completed booking, salary confirmation, and peer endorsement strengthens a verifiable Work Pass and Orbit score that travels with your profile.
                </p>
              </div>
              <p className="mt-6 border-t border-black/10 pt-4 text-[13px] font-medium text-[#111827]">
                Verified credentials · Associate vouches · Printable QR pass
              </p>
            </article>

            <article className="flex flex-col justify-between rounded-[20px] border border-black/10 bg-white p-6 sm:p-7 lg:col-span-7">
              <div>
                <h3 className="text-[19px] font-bold tracking-tight text-[#111827]">
                  04. Hits, Vibes &amp; Live Stage
                </h3>
                <p className="mt-2.5 max-w-[54ch] text-[14px] leading-relaxed text-[#4B5563]">
                  Share studio progress on Hits &amp; Vibes, build a following with KeepUp, and perform in Live Stage rooms and competitions with direct audience support.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-black/10 pt-4">
                <span className="text-[13px] font-medium text-[#4B5563]">KeepUp updates · Live Stage · Audience gifts</span>
                <Link
                  to="/vibes"
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-bold text-[#0A13E6] hover:underline"
                >
                  Explore Hits &amp; Vibes <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </article>
          </div>
        </section>

        {/* Final Conversion Block */}
        <section aria-label="Get started" className="mt-16 rounded-[24px] border border-[#0A13E6]/15 bg-white px-6 py-12 text-center sm:px-12 lg:mt-20">
          <p className="text-[13px] font-semibold text-[#0A13E6]">Your next discovery starts here</p>
          <h2 className="mx-auto mt-2 max-w-[20ch] text-[28px] font-extrabold tracking-tight text-[#111827] sm:text-[36px]" style={{ textWrap: 'balance' }}>
            Explore freely. Sign up only when you are ready to connect.
          </h2>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-4">
            <Link
              to="/showroom"
              className="ct-enter-button inline-flex min-h-[54px] shrink-0 items-center justify-center gap-2.5 whitespace-nowrap rounded-full px-8 text-[16px] font-bold"
            >
              Browse Public Showroom <ArrowRight size={19} aria-hidden="true" />
            </Link>
            <Link
              to="/auth?mode=signup"
              className="ct-auth-link inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-3 text-[14px] font-bold underline"
            >
              Sign Up / Log In
            </Link>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-black/10 bg-[#F5F3EF]">
        <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-8 px-4 py-10 sm:grid-cols-3 sm:px-6">
          <div>
            <Link to="/" className="ct-display-font text-[17px] font-extrabold tracking-tight text-[#111827]">
              Chombu<span className="text-[#0A13E6]">Tar</span>
            </Link>
            <p className="mt-2 text-[13px] leading-relaxed text-[#4B5563]">
              Own your spotlight. Talent discovery, milestone escrow, and verifiable Work Pass records across Nigeria.
            </p>
          </div>

          <div className="flex flex-col gap-2 text-[13px] font-medium text-[#374151]">
            <span className="font-bold text-[#111827]">Explore</span>
            <Link to="/showroom" className="w-fit hover:text-[#0A13E6] hover:underline">Showroom</Link>
            <Link to="/bento" className="w-fit hover:text-[#0A13E6] hover:underline">Bento Feed</Link>
            <Link to="/vibes" className="w-fit hover:text-[#0A13E6] hover:underline">Hits &amp; Vibes</Link>
            <Link to="/auth?mode=signup" className="w-fit hover:text-[#0A13E6] hover:underline">Create Account</Link>
          </div>

          <div className="flex flex-col justify-between gap-3 text-[13px] text-[#4B5563]">
            <div>
              <span className="font-bold text-[#111827]">Marketplace Protection</span>
              <p className="mt-2 leading-relaxed">
                Public previews never modify Orbit or move funds. Payments and bookings require an authenticated account.
              </p>
            </div>
            <p className="text-[12px] text-[#6B7280]">© 2026 ChombuTar</p>
          </div>
        </div>
      </footer>

      <GuestActionGate intent={gate} onClose={() => setGate(null)} />
    </div>
  )
}
