import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowRight, ArrowUpRight, BadgeCheck, Layers, Scale, ShieldCheck } from 'lucide-react'
import AuthFormCard from '../components/AuthFormCard.jsx'
import '../styles/guest.css'

const DISCOVERY_FEATURES = [
  {
    number: '01',
    title: 'Showroom',
    description:
      'Discover original work one showcase at a time. Browse curated portfolios, reels, availability days, and transparent pricing before signing up.',
    meta: 'Visual portfolios · Reels · Category filters',
    to: '/showroom',
    linkLabel: 'Browse Showroom',
    surface: 'bg-white',
    span: 'lg:col-span-7',
  },
  {
    number: '02',
    title: 'Bentofield',
    description:
      'Compare talents side by side in a ranked card gallery driven by verified activity, specialty categories, and real-world readiness.',
    meta: 'Talent cards · Orbit ranking · Specialties',
    to: '/bento',
    linkLabel: 'Browse Bentofield',
    surface: 'bg-[#F5F3EF]',
    span: 'lg:col-span-5',
  },
  {
    number: '03',
    title: 'Hits & Vibes',
    description:
      'Follow fresh creative updates, behind-the-scenes progress, and open community conversations across every talent field.',
    meta: 'Public updates · KeepUp · Discussions',
    to: '/vibes',
    linkLabel: 'Browse Hits & Vibes',
    surface: 'bg-white',
    span: 'lg:col-span-12',
  },
]

const TRUST_FEATURES = [
  {
    number: '04',
    title: 'Milestone Escrow',
    description:
      'Agreed deal amounts are secured in wallet escrow ahead of work. Funds release only at verified start and completion checkpoints, backed by structured dispute review when needed.',
    meta: 'Funded upfront · Checkpoint release · Dispute protection',
    surface: 'bg-[#F5F3EF]',
    span: 'lg:col-span-6',
  },
  {
    number: '05',
    title: 'Verified Niche Pass',
    description:
      'Every completed engagement, credential, and peer endorsement builds portable, verifiable proof of talent credibility that travels directly with your profile.',
    meta: 'Completed history · Peer endorsements · Verifiable proof',
    surface: 'bg-white',
    span: 'lg:col-span-6',
  },
]

const HERO_TRUST_BADGES = [
  {
    id: 'escrow',
    title: 'Milestone Escrow',
    subtitle: 'Checkpoint fund release',
    icon: ShieldCheck,
    floatClass: 'ct-trust-float-a',
    positionClass: 'xl:left-0 xl:top-[18%] lg:-left-2 lg:top-[11%]',
  },
  {
    id: 'niche-pass',
    title: 'Verified Niche Pass',
    subtitle: 'Portable talent proof',
    icon: BadgeCheck,
    floatClass: 'ct-trust-float-b',
    positionClass: 'xl:right-0 xl:top-[20%] lg:-right-2 lg:top-[12%]',
  },
  {
    id: 'dispute',
    title: 'Dispute Protection',
    subtitle: 'Structured review',
    icon: Scale,
    floatClass: 'ct-trust-float-c',
    positionClass: 'xl:left-2 xl:bottom-[17%] lg:left-0 lg:bottom-[8%]',
  },
  {
    id: 'ecosystem',
    title: '11 Engagement Types',
    subtitle: 'One trusted ecosystem',
    icon: Layers,
    floatClass: 'ct-trust-float-d',
    positionClass: 'xl:right-2 xl:bottom-[19%] lg:right-0 lg:bottom-[9%]',
  },
]

export default function Landing() {
  const [authModal, setAuthModal] = useState(null) // null | 'signup' | 'login'
  const lastTriggerRef = useRef(null)
  const overlayRef = useRef(null)

  const openAuth = useCallback((mode) => {
    lastTriggerRef.current = document.activeElement
    setAuthModal(mode)
  }, [])

  const closeAuth = useCallback(() => {
    setAuthModal(null)
    requestAnimationFrame(() => {
      if (lastTriggerRef.current && typeof lastTriggerRef.current.focus === 'function') {
        lastTriggerRef.current.focus()
      }
    })
  }, [])

  const scrollToLearnMore = useCallback(() => {
    const el = document.getElementById('learn-more')
    if (!el) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
  }, [])

  useEffect(() => {
    if (!authModal) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeAuth()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    requestAnimationFrame(() => {
      overlayRef.current?.focus({ preventScroll: true })
    })

    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [authModal, closeAuth])

  return (
    <div className="ct-landing min-h-screen">
      {/* Top Bar: stays z-40 and fully unblocked even while the auth popup is open */}
      <header className="ct-landing-topbar sticky top-0 z-40 h-16">
        <div className="mx-auto flex h-full max-w-[1200px] items-center justify-between gap-8 px-4 sm:px-6">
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
              Bentofield
            </Link>
            <Link
              to="/vibes"
              className="shrink-0 whitespace-nowrap text-[14px] font-medium text-[#374151] underline-offset-4 transition-colors hover:text-[#0A13E6] hover:underline"
            >
              Hits &amp; Vibes
            </Link>
            <button
              type="button"
              onClick={scrollToLearnMore}
              className="shrink-0 whitespace-nowrap text-[14px] font-medium text-[#374151] underline-offset-4 transition-colors hover:text-[#0A13E6] hover:underline"
            >
              Learn more
            </button>
          </nav>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => openAuth('login')}
              className="inline-flex min-h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-[#0A13E6]/25 bg-white px-5 py-2 text-[13px] font-bold text-[#0A13E6] transition-colors hover:border-[#0A13E6] hover:bg-[#0A13E6] hover:text-white"
            >
              Sign in
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-4 sm:px-6">
        {/* Centered Single-Column Welcome Hero with Entrance Animations & Floating Trust Badges */}
        <section
          aria-label="Welcome to Chombutar"
          className="ct-hero-shell relative flex min-h-[calc(100svh-4rem)] flex-col items-center justify-center py-16 text-center sm:py-24"
        >
          <div className="ct-hero-ambient" aria-hidden="true" />

          {/* Desktop floating trust badges flanking the centered hero without overlapping text or CTAs */}
          <div className="pointer-events-none hidden lg:block" aria-hidden="true">
            {HERO_TRUST_BADGES.map(({ id, title, subtitle, icon: Icon, floatClass, positionClass }) => (
              <div
                key={id}
                className={`ct-trust-badge ${floatClass} pointer-events-auto absolute z-10 text-left ${positionClass}`}
              >
                <span className="ct-trust-badge-icon">
                  <Icon size={17} aria-hidden="true" />
                </span>
                <div className="leading-tight">
                  <p className="text-[12.5px] font-bold tracking-tight text-[#111827]">{title}</p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#4B5563]">{subtitle}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="relative z-20 mx-auto max-w-[740px] space-y-6">
            <h1 className="ct-welcome-headline ct-hero-enter ct-hero-delay-1">
              Welcome to Chombutar - a platform where talents meet opportunities, potentials become reality, and endless possibilities come to life.
            </h1>
            <p className="ct-hero-copy ct-hero-enter ct-hero-delay-2 mx-auto max-w-[64ch]">
              You can showcase, discover, sponsor, and hire exceptional talents and skills across every field. Connect with opportunities, unlock potentials, and turn abilities into value and lots more—all within a trusted ecosystem secured by milestone-based escrow protection and Verified Niche Pass.
            </p>
          </div>

          <div className="ct-hero-enter ct-hero-delay-3 relative z-20 mt-10 flex w-full max-w-[720px] flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5">
            <button
              type="button"
              onClick={() => openAuth('signup')}
              className="ct-enter-button inline-flex min-h-[50px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-8 text-[15px] font-bold"
            >
              Sign up
            </button>
            <button
              type="button"
              onClick={() => openAuth('login')}
              className="inline-flex min-h-[50px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-black/20 bg-white px-8 text-[15px] font-bold text-[#111827] transition-colors hover:border-[#0A13E6] hover:text-[#0A13E6]"
            >
              Sign in
            </button>
            <Link
              to="/showroom"
              className="inline-flex min-h-[50px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#111827] px-7 text-[15px] font-bold text-white transition-colors hover:bg-[#0A13E6]"
            >
              Explore as a guest
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>

          <button
            type="button"
            onClick={scrollToLearnMore}
            className="ct-hero-enter ct-hero-delay-4 relative z-20 mt-6 inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-[14px] font-semibold text-[#0A13E6] underline underline-offset-4 transition-colors hover:text-[#080fb8]"
          >
            Learn more
            <ArrowDown size={15} aria-hidden="true" />
          </button>

          {/* Compact mobile/tablet trust badge grid below CTAs — per-card staggered wave */}
          <ul
            aria-label="Platform trust highlights"
            className="relative z-20 mt-8 grid w-full max-w-[540px] grid-cols-1 gap-2.5 text-left sm:grid-cols-2 lg:hidden"
          >
            {HERO_TRUST_BADGES.map(({ id, title, subtitle, icon: Icon }, idx) => (
              <li key={id} className={`ct-trust-badge ct-trust-mobile-card ct-trust-mobile-${idx} w-full`}>
                <span className="ct-trust-badge-icon">
                  <Icon size={16} aria-hidden="true" />
                </span>
                <div className="min-w-0 leading-tight">
                  <p className="truncate text-[12.5px] font-bold tracking-tight text-[#111827]">{title}</p>
                  <p className="mt-0.5 truncate text-[11px] font-medium text-[#4B5563]">{subtitle}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* Bottom Selected Platform Features (#learn-more) */}
        <section
          id="learn-more"
          aria-label="Key platform features"
          className="scroll-mt-20 border-t border-black/10 py-16 lg:py-20"
        >
          <div className="space-y-2">
            <h2 className="text-[24px] font-extrabold tracking-tight text-[#111827] sm:text-[30px]" style={{ textWrap: 'balance' }}>
              Core interfaces
            </h2>
            <p className="max-w-[60ch] text-[15px] leading-relaxed text-[#4B5563]">
              Three focused environments to discover work, compare talent, and stay connected with creators.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-12">
            {DISCOVERY_FEATURES.map((item) => (
              <article
                key={item.title}
                className={`flex flex-col justify-between rounded-[20px] border border-black/10 p-6 sm:p-7 ${item.surface} ${item.span}`}
              >
                <div>
                  <h3 className="text-[19px] font-bold tracking-tight text-[#111827]">
                    {item.number}. {item.title}
                  </h3>
                  <p className="mt-2.5 max-w-[60ch] text-[14.5px] leading-relaxed text-[#4B5563]">
                    {item.description}
                  </p>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-black/10 pt-4">
                  <span className="text-[13px] font-medium text-[#4B5563]">{item.meta}</span>
                  <Link
                    to={item.to}
                    className="inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap text-[13.5px] font-bold text-[#0A13E6] hover:underline"
                  >
                    {item.linkLabel}
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>

          <div className="mt-14 space-y-2">
            <h2 className="text-[24px] font-extrabold tracking-tight text-[#111827] sm:text-[30px]" style={{ textWrap: 'balance' }}>
              Trust &amp; verification
            </h2>
            <p className="max-w-[60ch] text-[15px] leading-relaxed text-[#4B5563]">
              Built-in safeguards protecting payments, agreed deliverables, and credible talent records.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-12">
            {TRUST_FEATURES.map((item) => (
              <article
                key={item.title}
                className={`flex flex-col justify-between rounded-[20px] border border-black/10 p-6 sm:p-7 ${item.surface} ${item.span}`}
              >
                <div>
                  <h3 className="text-[19px] font-bold tracking-tight text-[#111827]">
                    {item.number}. {item.title}
                  </h3>
                  <p className="mt-2.5 max-w-[58ch] text-[14.5px] leading-relaxed text-[#4B5563]">
                    {item.description}
                  </p>
                </div>
                <p className="mt-6 border-t border-black/10 pt-4 text-[13px] font-medium text-[#111827]">
                  {item.meta}
                </p>
              </article>
            ))}
          </div>

          <div className="mt-12 flex flex-wrap items-center justify-center gap-3 pt-4">
            <button
              type="button"
              onClick={() => openAuth('signup')}
              className="ct-enter-button inline-flex min-h-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-7 text-[14.5px] font-bold"
            >
              Sign up
            </button>
            <button
              type="button"
              onClick={() => openAuth('login')}
              className="inline-flex min-h-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-black/20 bg-white px-7 text-[14.5px] font-bold text-[#111827] transition-colors hover:border-[#0A13E6] hover:text-[#0A13E6]"
            >
              Sign in
            </button>
            <Link
              to="/showroom"
              className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#111827] px-6 text-[14.5px] font-bold text-white transition-colors hover:bg-[#0A13E6]"
            >
              Explore as a guest
              <ArrowRight size={16} aria-hidden="true" />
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
              Own your spotlight. Talent discovery, milestone escrow, and Verified Niche Pass.
            </p>
          </div>

          <div className="flex flex-col gap-2 text-[13px] font-medium text-[#374151]">
            <span className="font-bold text-[#111827]">Explore</span>
            <Link to="/showroom" className="w-fit hover:text-[#0A13E6] hover:underline">Showroom</Link>
            <Link to="/bento" className="w-fit hover:text-[#0A13E6] hover:underline">Bentofield</Link>
            <Link to="/vibes" className="w-fit hover:text-[#0A13E6] hover:underline">Hits &amp; Vibes</Link>
            <button type="button" onClick={() => openAuth('signup')} className="w-fit text-left hover:text-[#0A13E6] hover:underline">
              Create account
            </button>
          </div>

          <div className="flex flex-col justify-between gap-3 text-[13px] text-[#4B5563]">
            <div>
              <span className="font-bold text-[#111827]">Marketplace Protection</span>
              <p className="mt-2 leading-relaxed">
                Public previews remain read-only. Payments, bookings, and account actions require signing in.
              </p>
            </div>
            <p className="text-[12px] text-[#6B7280]">© 2026 ChombuTar</p>
          </div>
        </div>
      </footer>

      {/* In-Page Auth Overlay: covers & blocks everything strictly below the sticky top bar (top-16) */}
      {authModal && (
        <div
          ref={overlayRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={authModal === 'signup' ? 'Sign up to ChombuTar' : 'Sign in to ChombuTar'}
          onClick={closeAuth}
          className="ct-auth-overlay fixed inset-x-0 bottom-0 top-16 z-30 flex items-start justify-center overflow-y-auto bg-black/50 p-4 backdrop-blur-[2px] sm:p-6"
        >
          <div
            className="ct-auth-overlay-panel my-auto w-full max-w-[448px]"
            onClick={(event) => event.stopPropagation()}
          >
            <AuthFormCard embedded initialMode={authModal} onClose={closeAuth} />
          </div>
        </div>
      )}
    </div>
  )
}
