// Path: src/components/Layout.jsx
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { Menu, Plus, MessageCircle, Radio } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DesktopSidebar, MobileDrawer, BrandMark } from './Sidebar.jsx'
import BottomNav from './BottomNav.jsx'
import PageTour from './PageTour.jsx'
import { useAuth } from '../context/AuthContext'
import NotificationsMenu from './NotificationsMenu.jsx'
import WorkPassDrawer from './WorkPassDrawer.jsx'
import ProfileMenu from './ProfileMenu.jsx'
import CreateGateway, { resolveCreateAction } from './CreateGateway.jsx'
import AddShowroomMedia from './AddShowroomMedia.jsx'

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
  // Preserve cross-tab Back behavior: returning across major sections lands on Unified Home.
  useEffect(()=>{
    const primary=path=>{
      const root=String(path||'').split('/')[1]
      return ['home','explore','showroom','bento','vibes','my-hats','deals','live'].includes(root)?root:null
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
  const [workPassOpen,setWorkPassOpen]=useState(false)
  const [createGatewayOpen,setCreateGatewayOpen]=useState(false)
  const [showroomAddOpen,setShowroomAddOpen]=useState(false)
  const openWorkPass=useCallback(()=>setWorkPassOpen(true),[])
  const closeWorkPass=useCallback(()=>setWorkPassOpen(false),[])
  const handleUniversalCreate=useCallback(()=>{
    const action=resolveCreateAction(location.pathname)
    if(action==='showroom'){
      window.dispatchEvent(new CustomEvent('chombutar:open-showroom-create'))
      return
    }
    if(action==='bentofield'){
      navigate('/create')
      return
    }
    if(action==='vibes'){
      window.dispatchEvent(new CustomEvent('chombutar:focus-vibe-composer'))
      return
    }
    setCreateGatewayOpen(true)
  },[location.pathname,navigate])

  useEffect(() => {
    localStorage.setItem('chombutar_sidebar_collapsed', collapsed ? '1' : '0')
  }, [collapsed])

  // Close the mobile drawer automatically whenever the route changes (e.g.
  // browser back/forward), in addition to the explicit onNavigate close.
  useEffect(() => {
    setDrawerOpen(false)
  }, [location.pathname])
  useEffect(() => { setWorkPassOpen(false); setCreateGatewayOpen(false) }, [location.pathname])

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
      <DesktopSidebar collapsed={collapsed} onOpenWorkPass={openWorkPass} />
      <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />

      {/* One responsive header.
          Left  : menu button, then the brand. The menu button opens the drawer
                  on mobile and collapses/expands the sidebar on desktop.
          Right : search, create, messages, alerts, then profile.
                  The discovery feed shows both Talent and Client Hats.
          Mobile it is sticky and in flow (h-14 + 1.5px border); on desktop it
          is fixed, full width (h-16) and the sidebar sits underneath it. */}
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

            {/* Keep the actual name visible on every route. Search belongs to Showroom. */}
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

              <Link to="/live" aria-label="Live" title="Watch live" className={QUICK_ACTION}>
                <Radio size={19} aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={handleUniversalCreate}
                aria-label="Create"
                title="Create"
                className={`${QUICK_ACTION} hidden sm:flex`}
              >
                <Plus size={21} aria-hidden="true" />
              </button>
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

      {workPassOpen && user?.username && <WorkPassDrawer username={user.username} onClose={closeWorkPass} />}
      <CreateGateway
        open={createGatewayOpen}
        onClose={() => setCreateGatewayOpen(false)}
        onSelectShowroom={() => setShowroomAddOpen(true)}
        onSelectBentofield={() => navigate('/create')}
        onSelectVibes={() => navigate('/vibes?compose=1')}
      />
      {user?.id && (
        <AddShowroomMedia
          open={showroomAddOpen}
          onClose={() => setShowroomAddOpen(false)}
          onAdded={() => navigate('/showroom')}
        />
      )}
      <BottomNav onCreate={handleUniversalCreate} onOpenWorkPass={openWorkPass} workPassOpen={workPassOpen} />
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

