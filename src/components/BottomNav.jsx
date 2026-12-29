// Path: src/components/BottomNav.jsx
import { NavLink, useLocation } from 'react-router-dom'
import { House, Compass, Plus, Briefcase, Wallet } from 'lucide-react'
import { resolveNavContext } from '../../shared/homePost.js'

function BottomNavLink({ to, end, icon: Icon, label, matchPrefixes = [] }) {
  const location = useLocation()
  const extraActive = matchPrefixes.some((prefix) => location.pathname.startsWith(prefix))
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `relative flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] min-w-0 font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#0A13E6] ${
          isActive || extraActive ? 'text-[#0A13E6]' : 'text-black/55 hover:text-black'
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
 * Locked primary bottom navigation — EXACTLY 5 tabs in this exact order:
 * 1. Home
 * 2. Explore
 * 3. Create
 * 4. My Desk
 * 5. Wallet
 */
export default function BottomNav({ onCreate }) {
  const location = useLocation()
  const navContext = resolveNavContext(location.pathname)

  return (
    <nav
      data-nav-context={navContext}
      className="md:hidden fixed bottom-0 inset-x-0 z-20 h-[60px] bg-white/95 backdrop-blur-xl border-t-[1.5px] border-black flex items-stretch"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      <BottomNavLink to="/home" end icon={House} label="Home" />
      <BottomNavLink
        to="/explore"
        icon={Compass}
        label="Explore"
        matchPrefixes={['/showroom', '/bento', '/vibes', '/matches', '/hall-of-fame']}
      />
      <CreateNavButton onCreate={onCreate} label="Create" />
      <BottomNavLink
        to="/desk"
        icon={Briefcase}
        label="My Desk"
        matchPrefixes={['/opportunities', '/calendar']}
      />
      <BottomNavLink to="/wallet" icon={Wallet} label="Wallet" />
    </nav>
  )
}
