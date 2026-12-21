// Path: src/components/BottomNav.jsx
import { NavLink } from 'react-router-dom'
import { House, Compass, Plus } from 'lucide-react'
import WorkPassNavIcon from './WorkPassNavIcon.jsx'

function BottomNavLink({ to, end, icon: Icon, label }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `relative flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] min-w-0 font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#0A13E6] ${
          isActive ? 'text-[#0A13E6]' : 'text-black/50'
        }`
      }
    >
      <Icon size={20} aria-hidden="true" />
      <span className="whitespace-nowrap">{label}</span>
    </NavLink>
  )
}

export default function BottomNav({ onCreate, onOpenWorkPass, workPassOpen = false }) {
  return (
    <nav
      className="md:hidden fixed bottom-0 inset-x-0 z-20 h-[60px] bg-white/95 backdrop-blur-xl border-t-[1.5px] border-black flex items-stretch"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      <BottomNavLink to="/home" end icon={House} label="Home" />
      <BottomNavLink to="/explore" icon={Compass} label="Explore" />
      <button
        type="button"
        onClick={onCreate}
        aria-label="Create"
        className="relative flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] min-w-0 font-bold text-[#0A13E6] transition-transform active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#0A13E6]"
      >
        <span className="grid h-8 w-8 place-items-center rounded-full bg-[#0A13E6] text-white shadow-sm">
          <Plus size={20} aria-hidden="true" />
        </span>
        <span className="whitespace-nowrap">Create</span>
      </button>
      <button
        type="button"
        onClick={onOpenWorkPass}
        aria-label="Open my Niche Card"
        aria-pressed={workPassOpen}
        className={`relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
          workPassOpen ? 'text-[#0A13E6]' : 'text-black/50 hover:text-[#0A13E6]'
        }`}
      >
        <WorkPassNavIcon size={24} />
        <span className="whitespace-nowrap">Niche Card</span>
      </button>
    </nav>
  )
}
