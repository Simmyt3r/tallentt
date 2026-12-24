// Path: src/components/Sidebar.jsx
import { NavLink, useLocation } from 'react-router-dom'
import { House, Compass, PlusCircle, Wallet, ShieldCheck, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { NAV_WORKFLOW_LINKS, NAV_SECONDARY } from '../lib/nav'
import { resolveNavContext, canCreateInContext } from '../../shared/homePost.js'

function SidebarLink({ to, icon: Icon, label, end, collapsed, onNavigate }) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        `group relative flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-[13.5px] font-semibold transition-colors ${
          collapsed ? 'justify-center' : ''
        } ${
          isActive
            ? 'bg-[#0A13E6] text-white'
            : 'text-black/70 hover:bg-black/[0.05] hover:text-black'
        }`
      }
    >
      <Icon size={18} className="shrink-0" />
      {!collapsed && <span className="truncate">{label}</span>}
      {collapsed && (
        <span className="pointer-events-none absolute left-full ml-2 whitespace-nowrap rounded-md bg-black px-2 py-1 text-[11px] font-semibold text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 z-50">
          {label}
        </span>
      )}
    </NavLink>
  )
}

function SidebarAction({ icon: Icon, label, collapsed, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={collapsed ? label : undefined}
      className={`group relative flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-[13.5px] font-bold text-[#0A13E6] bg-[#E9ECFF] hover:bg-[#DDE3FF] transition-colors ${
        collapsed ? 'justify-center' : ''
      }`}
    >
      <Icon size={18} className="shrink-0" />
      {!collapsed && <span className="truncate">{label}</span>}
      {collapsed && (
        <span className="pointer-events-none absolute left-full ml-2 whitespace-nowrap rounded-md bg-black px-2 py-1 text-[11px] font-semibold text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 z-50">
          {label}
        </span>
      )}
    </button>
  )
}

/**
 * Dynamic sidebar navigation mirroring the exact active-interface matrix:
 * - Home: Home · Explore · Create · Wallet (no Niche Card)
 * - Showroom / Bentofield: Home · Explore · Create · Chats · Deals · Negotiation Centre · Dispute Centre
 * - Hits & Vibes / Advertise / Vault & Ranking / Other Explore: Home · Explore · Wallet (no Create button)
 */
function SidebarContent({ collapsed, onNavigate, onCreate }) {
  const { user } = useAuth()
  const location = useLocation()
  const navContext = resolveNavContext(location.pathname)
  const isWorkflow = navContext === 'showroom' || navContext === 'bentofield'
  const showCreate = canCreateInContext(navContext)

  const handleCreateClick = () => {
    onNavigate?.()
    onCreate?.()
  }

  return (
    <nav data-nav-context={navContext} className="flex-1 overflow-y-auto overflow-x-visible px-2.5 py-3 space-y-5">
      <div className="space-y-1">
        {!collapsed && (
          <p className="px-3 pb-1 text-[10.5px] font-bold uppercase tracking-widest text-black/40">
            Navigation
          </p>
        )}
        <SidebarLink to="/home" end icon={House} label="Home" collapsed={collapsed} onNavigate={onNavigate} />
        <SidebarLink to="/explore" icon={Compass} label="Explore" collapsed={collapsed} onNavigate={onNavigate} />
        {showCreate && (
          <SidebarAction icon={PlusCircle} label="Create" collapsed={collapsed} onClick={handleCreateClick} />
        )}
        {!isWorkflow && (
          <SidebarLink to="/wallet" icon={Wallet} label="Wallet" collapsed={collapsed} onNavigate={onNavigate} />
        )}
      </div>

      {isWorkflow && (
        <div className="space-y-1">
          {!collapsed && (
            <p className="px-3 pb-1 text-[10.5px] font-bold uppercase tracking-widest text-black/40">
              {navContext === 'showroom' ? 'Showroom' : 'Bentofield'}
            </p>
          )}
          {NAV_WORKFLOW_LINKS.map((item) => (
            <SidebarLink key={item.to} {...item} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
        </div>
      )}

      {!showCreate && navContext === 'vibes' && !collapsed && (
        <p className="px-3 text-[11.5px] leading-relaxed text-black/50">
          Use &ldquo;Say something…&rdquo; in Hits &amp; Vibes to share an update.
        </p>
      )}

      {navContext !== 'home' && (
        <div className="space-y-1">
          {!collapsed && (
            <p className="px-3 pb-1 text-[10.5px] font-bold uppercase tracking-widest text-black/40">
              Account
            </p>
          )}
          {NAV_SECONDARY.map((item) => (
            <SidebarLink key={item.to} {...item} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
          {user?.isAdmin && (
            <NavLink
              to="/admin"
              onClick={onNavigate}
              title={collapsed ? 'Admin' : undefined}
              className={({ isActive }) =>
                `group relative flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-[13.5px] font-semibold transition-colors ${
                  collapsed ? 'justify-center' : ''
                } ${isActive ? 'bg-black text-white' : 'text-black/70 hover:bg-black/[0.05] hover:text-black'}`
              }
            >
              <ShieldCheck size={18} className="shrink-0" />
              {!collapsed && <span className="truncate">Admin</span>}
            </NavLink>
          )}
        </div>
      )}
    </nav>
  )
}

export function BrandMark({ className = '' }) {
  return (
    <NavLink to="/home" className={`flex items-center min-w-0 ${className}`} aria-label="ChombuTar home">
      <img src="/logo.png" alt="ChombuTar" className="h-12 w-12 rounded-full border-[1.5px] border-black object-cover shrink-0" />
    </NavLink>
  )
}

export function DesktopSidebar({ collapsed, onCreate }) {
  return (
    <aside
      id="desktop-sidebar"
      className={`hidden md:flex fixed top-16 bottom-0 left-0 z-30 flex-col border-r-[1.5px] border-black bg-[#FAFAF8] transition-[width] duration-200 ease-out ${
        collapsed ? 'w-[72px]' : 'w-[236px]'
      }`}
    >
      <SidebarContent collapsed={collapsed} onCreate={onCreate} />
    </aside>
  )
}

export function MobileDrawer({ open, onClose, onCreate }) {
  return (
    <>
      <div
        onClick={onClose}
        className={`md:hidden fixed inset-0 z-40 bg-black/40 transition-opacity duration-200 ${
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />
      <aside
        id="mobile-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
        aria-hidden={!open}
        className={`md:hidden fixed inset-y-0 left-0 z-50 flex w-[82%] max-w-[300px] flex-col bg-[#FAFAF8] border-r-[1.5px] border-black transition-transform duration-200 ease-out ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-start h-16 shrink-0 border-b border-black/10 px-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="w-8 h-8 rounded-full border border-black/10 grid place-items-center text-black/60 hover:bg-black/[0.06]"
          >
            <X size={16} />
          </button>
        </div>
        <SidebarContent collapsed={false} onNavigate={onClose} onCreate={onCreate} />
      </aside>
    </>
  )
}