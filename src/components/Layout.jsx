// Path: src/components/Layout.jsx
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { Menu, Plus, MessageCircle, Radio } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DesktopSidebar, MobileDrawer, BrandMark } from './Sidebar.jsx'
import BottomNav from './BottomNav.jsx'
import PageTour from './PageTour.jsx'
import { useAuth } from '../context/AuthContext'
import NotificationsMenu from './NotificationsMenu.jsx'
import ProfileMenu from './ProfileMenu.jsx'
import HomeCardManagerModal from './HomeCardManagerModal.jsx'
import AsooAiLauncher from './AsooAiLauncher.jsx'
import AsooAiIcon from './AsooAiIcon.jsx'
import { resolveNavContext, canCreateInContext } from '../../shared/homePost.js'

// Facebook-style quick actions without any role-based browsing switch.
const MENU_BUTTON =
  'h-8 w-8 md:h-10 md:w-10 shrink-0 place-items-center rounded-full text-black transition-colors hover:bg-black/[0.06] active:bg-black/[0.1]'
const QUICK_ACTION =
  'relative h-8 w-8 sm:h-10 sm:w-10 shrink-0 rounded-full border border-black/10 bg-white text-black/70 shadow-sm flex items-center justify-center transition-colors hover:bg-[#E7E9FF] hover:text-[#0A13E6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6]'

export default function Layout({ children }) {
  const location = useLocation()
  const navigate = useNavigate()
  const navigationType=useNavigationType()
  const lastPath=useRef(location.pathname)
  const { user } = useAuth()
  const navContext = resolveNavContext(location.pathname)
  const showCreate = canCreateInContext(navContext)

  // Preserve cross-tab Back behavior: returning across major sections lands on Unified Home.
  useEffect(()=>{
    const primary=path=>{
      const root=String(path||'').split('/')[1]
      return ['home','explore','desk','wallet','rankings','corporate','business','asoo','showroom','bento','vibes','my-hats','deals','live'].includes(root)?root:null
    }
    const previous=lastPath.current
    const from=primary(previous),to=primary(location.pathname)
    lastPath.current=location.pathname
    if(navigationType==='POP'&&from&&to&&from!==to&&to!=='home'){
      navigate('/home',{replace:true})
    }
  },[location.pathname,navigationType,navigate])
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('chombutar_sidebar_collapsed') === '1')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [homeCardManagerOpen, setHomeCardManagerOpen] = useState(false)

  const handleUniversalCreate = useCallback(() => {
    if (navContext === 'showroom') {
      window.dispatchEvent(new CustomEvent('chombutar:open-showroom-create'))
      return
    }
    if (navContext === 'bentofield') {
      navigate('/create')
      return
    }
    setHomeCardManagerOpen(true)
  }, [navContext, navigate])

  useEffect(() => {
    const openManager = () => setHomeCardManagerOpen(true)
    window.addEventListener('chombutar:open-home-card-manager', openManager)
    return () => window.removeEventListener('chombutar:open-home-card-manager', openManager)
  }, [])

  useEffect(() => {
    localStorage.setItem('chombutar_sidebar_collapsed', collapsed ? '1' : '0')
  }, [collapsed])

  // Close the mobile drawer and Home Card manager automatically whenever the route changes
  // so no interface-specific fields or dialogs carry over across interfaces.
  useEffect(() => {
    setDrawerOpen(false)
    setHomeCardManagerOpen(false)
  }, [location.pathname])

  // Prevent background scroll while the drawer is open (mirrors the
  // existing .modal-open pattern used elsewhere in the app).
  useEffect(() => {
    document.documentElement.classList.toggle('modal-open', drawerOpen)
    document.body.classList.toggle('modal-open', drawerOpen)
    return () => {
      document.documentElement.classList.remove('modal-open')
      document.body.classList.remove('modal-open')
    }
  }, [drawerOpen])

  // Close on Escape for keyboard users.
  useEffect(() => {
    if (!drawerOpen) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])


  const isInbox = location.pathname.startsWith('/inbox')

  return (
    <div
      className={`${isInbox ? 'h-[100dvh] overflow-hidden flex flex-col' : 'min-h-screen'} bg-[#F7F3EB] text-black antialiased`}
      style={{ '--ct-sidebar-width': collapsed ? '72px' : '236px' }}
    >
      <DesktopSidebar collapsed={collapsed} onCreate={handleUniversalCreate} />
      <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} onCreate={handleUniversalCreate} />

      {/* One responsive header.
          Left  : menu button, then the brand. The menu button opens the drawer
                  on mobile and collapses/expands the sidebar on desktop.
          Right : live, context-aware create (hidden on non-creation interfaces),
                  messages, alerts, then profile. */}
      <header className="sticky top-0 z-20 shrink-0 border-b-[1.5px] border-black bg-[#F7F3EB]/95 backdrop-blur-xl md:fixed md:inset-x-0 md:h-16">
        <div className="flex h-14 items-center justify-between gap-2 px-3 md:h-full md:px-4">
          <div className="flex min-w-0 items-center gap-1.5 md:gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu"
              aria-expanded={drawerOpen}
              aria-controls="mobile-drawer"
              className={`${MENU_BUTTON} grid md:hidden`}
            >
              <Menu size={22} />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              aria-controls="desktop-sidebar"
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className={`${MENU_BUTTON} hidden md:grid`}
            >
              <Menu size={22} />
            </button>

            {/* Keep the actual name visible on every route. Search belongs to Showroom/Home. */}
            <div className="flex min-w-0 items-center gap-2 md:hidden">
              <img src="/logo.png" alt="ChombuTar" className="h-6 w-6 shrink-0 rounded-full object-cover" />
              <h1 className="block whitespace-nowrap text-left text-[13px] min-[375px]:text-[16px] font-black tracking-tight">
                ChombuTar
              </h1>
            </div>

            {/* Desktop brand and full wordmark */}
            <div className="hidden min-w-0 md:flex items-center gap-2">
              <BrandMark />
              <Link to="/home" className="whitespace-nowrap text-[17px] font-black tracking-tight" aria-label="ChombuTar home">ChombuTar</Link>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1 md:gap-2">
            <nav className="flex shrink-0 items-center gap-1 md:gap-2" aria-label="Quick actions">

              <Link to="/asoo" aria-label="Open Asoo AI" title="Asoo AI" className={QUICK_ACTION}>
                <AsooAiIcon size={22} />
              </Link>
              <Link to="/live" aria-label="Live" title="Watch live" className={QUICK_ACTION}>
                <Radio size={19} aria-hidden="true" />
              </Link>
              {showCreate && (
                <button
                  type="button"
                  onClick={handleUniversalCreate}
                  aria-label="Create"
                  title="Create"
                  className={`${QUICK_ACTION} hidden sm:flex`}
                >
                  <Plus size={21} aria-hidden="true" />
                </button>
              )}
              <Link to="/inbox"
                aria-label="Open Inbox" title="Inbox" className={QUICK_ACTION}>
                <MessageCircle size={20} aria-hidden="true" />
              </Link>
              <NotificationsMenu className="flex"
                buttonClassName={QUICK_ACTION} iconSize={19} />
            </nav>
            <ProfileMenu />
          </div>
        </div>
      </header>

      {user?.id && homeCardManagerOpen && (
        <HomeCardManagerModal
          onClose={() => setHomeCardManagerOpen(false)}
          onSaved={(updated) => {
            window.dispatchEvent(new CustomEvent('chombutar:home-cards-updated', { detail: updated }))
          }}
        />
      )}
      <BottomNav onCreate={handleUniversalCreate} />
      <AsooAiLauncher />
      <PageTour />

      <main
        className={`w-full min-w-0 ${isInbox ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : ''} transition-[padding] duration-200 ease-out ${collapsed ? 'md:pl-[72px]' : 'md:pl-[236px]'}`}
      >
        <div
          className={
            isInbox
              ? 'w-full min-w-0 flex-1 min-h-0 flex flex-col overflow-hidden max-w-[1600px] mx-auto px-0 md:px-6 lg:px-8 pt-0 pb-[60px] md:pb-3 md:pt-16'
              : 'w-full min-w-0 max-w-[1600px] mx-auto px-4 md:px-6 lg:px-8 pt-5 pb-[76px] md:pb-7 md:pt-[calc(64px+1.75rem)]'
          }
        >
          {children}
        </div>
      </main>
    </div>
  )
}

