// Path: src/components/BottomNav.jsx
import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import {
  House,
  Compass,
  Plus,
  Wallet,
  MessageCircle,
  Handshake,
  MoreHorizontal,
  ArrowLeftRight,
  Scale,
  X,
} from 'lucide-react'
import { resolveNavContext } from '../../shared/homePost.js'

function BottomNavLink({ to, end, icon: Icon, label }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `relative flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] min-w-0 font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#0A13E6] ${
          isActive ? 'text-[#0A13E6]' : 'text-black/55 hover:text-black'
        }`
      }
    >
      <Icon size={20} aria-hidden="true" />
      <span className="whitespace-nowrap">{label}</span>
    </NavLink>
  )
}

function CreateNavButton({ onCreate, label = 'Create' }) {
  return (
    <button
      type="button"
      onClick={onCreate}
      aria-label={label}
      className="relative flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] min-w-0 font-bold text-[#0A13E6] transition-transform active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#0A13E6]"
    >
      <span className="grid h-8 w-8 place-items-center rounded-full bg-[#0A13E6] text-white shadow-sm">
        <Plus size={20} aria-hidden="true" />
      </span>
      <span className="whitespace-nowrap">{label}</span>
    </button>
  )
}

/**
 * Dynamic context-aware mobile navigation bar:
 * - Home: ONLY Home · Explore · Create · Wallet (no Niche Card)
 * - Showroom & Bentofield: Create · Chats · Deals · More (Negotiation Centre, Dispute Centre, Home, Explore)
 * - Hits & Vibes / Advertise / Vault & Ranking / other Explore pages: Home · Explore · Wallet (NO Create button)
 */
export default function BottomNav({ onCreate }) {
  const location = useLocation()
  const navContext = resolveNavContext(location.pathname)
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    setMoreOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!moreOpen) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [moreOpen])

  const isWorkflowBar = navContext === 'showroom' || navContext === 'bentofield'
  const showHomeCreate = navContext === 'home'

  return (
    <>
      {isWorkflowBar && moreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More workspace options"
          className="md:hidden fixed inset-0 z-40 flex items-end bg-black/45"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t-[1.5px] border-black bg-[#F7F3EB] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-[15px] font-black text-black">
                {navContext === 'showroom' ? 'Showroom tools' : 'Bentofield tools'}
              </p>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="grid h-10 w-10 place-items-center rounded-full border border-black/15 bg-white text-black/75"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-2">
              <NavLink
                to="/negotiations"
                onClick={() => setMoreOpen(false)}
                className="flex min-h-12 items-center gap-3 rounded-xl border border-black/15 bg-white px-4 text-[14px] font-bold text-black hover:border-[#0A13E6]"
              >
                <ArrowLeftRight size={18} className="text-[#0A13E6]" aria-hidden="true" />
                <span>Negotiation Centre</span>
              </NavLink>
              <NavLink
                to="/disputes"
                onClick={() => setMoreOpen(false)}
                className="flex min-h-12 items-center gap-3 rounded-xl border border-black/15 bg-white px-4 text-[14px] font-bold text-black hover:border-[#0A13E6]"
              >
                <Scale size={18} className="text-[#0A13E6]" aria-hidden="true" />
                <span>Dispute Centre</span>
              </NavLink>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-black/10">
                <NavLink
                  to="/home"
                  onClick={() => setMoreOpen(false)}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-black/15 bg-white px-3 text-[13px] font-bold text-black/80"
                >
                  <House size={16} aria-hidden="true" />
                  <span>Home</span>
                </NavLink>
                <NavLink
                  to="/explore"
                  onClick={() => setMoreOpen(false)}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-black/15 bg-white px-3 text-[13px] font-bold text-black/80"
                >
                  <Compass size={16} aria-hidden="true" />
                  <span>Explore</span>
                </NavLink>
              </div>
            </div>
          </div>
        </div>
      )}

      <nav
        data-nav-context={navContext}
        className="md:hidden fixed bottom-0 inset-x-0 z-20 h-[60px] bg-white/95 backdrop-blur-xl border-t-[1.5px] border-black flex items-stretch"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Primary"
      >
        {showHomeCreate && (
          <>
            <BottomNavLink to="/home" end icon={House} label="Home" />
            <BottomNavLink to="/explore" icon={Compass} label="Explore" />
            <CreateNavButton onCreate={onCreate} label="Create" />
            <BottomNavLink to="/wallet" icon={Wallet} label="Wallet" />
          </>
        )}

        {isWorkflowBar && (
          <>
            <CreateNavButton onCreate={onCreate} label="Create" />
            <BottomNavLink to="/inbox" icon={MessageCircle} label="Chats" />
            <BottomNavLink to="/deals" icon={Handshake} label="Deals" />
            <button
              type="button"
              onClick={() => setMoreOpen((open) => !open)}
              aria-label="More options"
              aria-expanded={moreOpen}
              className={`relative flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] min-w-0 font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#0A13E6] ${
                moreOpen || ['/negotiations', '/disputes'].some((p) => location.pathname.startsWith(p))
                  ? 'text-[#0A13E6]'
                  : 'text-black/55 hover:text-black'
              }`}
            >
              <MoreHorizontal size={20} aria-hidden="true" />
              <span className="whitespace-nowrap">More</span>
            </button>
          </>
        )}

        {!showHomeCreate && !isWorkflowBar && (
          <>
            <BottomNavLink to="/home" end icon={House} label="Home" />
            <BottomNavLink to="/explore" icon={Compass} label="Explore" />
            <BottomNavLink to="/wallet" icon={Wallet} label="Wallet" />
          </>
        )}
      </nav>
    </>
  )
}
