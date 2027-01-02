// Path: src/lib/nav.js
import {
  House,
  Compass,
  Store,
  LayoutGrid,
  MessageSquareHeart,
  MessageCircle,
  Handshake,
  Wallet as WalletIcon,
  ArrowLeftRight,
  Scale,
  Megaphone,
  Crown,
  CircleHelp,
  Settings,
  CircleDollarSign,
} from 'lucide-react'

export { resolveNavContext, canCreateInContext } from '../../shared/homePost.js'

export const NAV_INTERFACES = [
  { to: '/showroom', icon: Store, label: 'Showroom' },
  { to: '/bento', icon: LayoutGrid, label: 'Bentofield' },
  { to: '/vibes', icon: MessageSquareHeart, label: 'Hits & Vibes' },
  { to: '/matches', icon: Crown, label: 'My Matches' },
  { to: '/hall-of-fame', icon: Crown, label: 'Hall of Fame' },
]

export const NAV_HOME_LINKS = [
  { to: '/home', icon: House, label: 'Home', end: true },
  { to: '/explore', icon: Compass, label: 'Explore' },
  { to: '/wallet', icon: WalletIcon, label: 'Wallet' },
]

export const NAV_WORKFLOW_LINKS = [
  { to: '/inbox', icon: MessageCircle, label: 'Chats' },
  { to: '/deals', icon: Handshake, label: 'Deals' },
  { to: '/negotiations', icon: ArrowLeftRight, label: 'Negotiation Centre' },
  { to: '/disputes', icon: Scale, label: 'Dispute Centre' },
]

export const NAV_SECONDARY = [
  { to: '/settings', icon: Settings, label: 'Settings' },
  { to: '/help', icon: CircleHelp, label: 'Help & Guides' },
]

// Backwards-compatible exports referenced by older utility modules if needed.
export const NAV_PRIMARY = NAV_HOME_LINKS

const TITLES = [
  { test: (p) => p === '/' || p === '/home', title: 'Home' },
  { test: (p) => p.startsWith('/explore'), title: 'Explore' },
  { test: (p) => p.startsWith('/desk'), title: 'My Desk' },
  { test: (p) => p.startsWith('/rankings'), title: 'My Rankings' },
  { test: (p) => p.startsWith('/asoo'), title: 'Asoo AI' },
  { test: (p) => p.startsWith('/corporate') || p.startsWith('/business'), title: 'Corporate Dashboard' },
  { test: (p) => p.startsWith('/matches'), title: 'My Matches' },
  { test: (p) => p.startsWith('/opportunities'), title: 'Opportunities (EOMS)' },
  { test: (p) => p.startsWith('/calendar'), title: 'Global Calendar' },
  { test: (p) => p.startsWith('/hall-of-fame'), title: 'Hall of Fame' },
  { test: (p) => p === '/bento', title: 'Bentofield' },
  { test: (p) => p.startsWith('/vibes'), title: 'Hits & Vibes' },
  { test: (p) => p.startsWith('/inbox'), title: 'Chats' },
  { test: (p) => p.startsWith('/chats'), title: 'Associates Chat' },
  { test: (p) => p.startsWith('/messages'), title: 'Bento Chat' },
  { test: (p) => p.startsWith('/negotiations'), title: 'Negotiation Centre' },
  { test: (p) => p.startsWith('/notifications'), title: 'Notifications' },
  { test: (p) => p.startsWith('/showroom'), title: 'Showroom' },
  { test: (p) => p.startsWith('/deals'), title: 'Deals' },
  { test: (p) => p.startsWith('/my-hats'), title: 'My Hats' },
  { test: (p) => p.startsWith('/create'), title: 'Create' },
  { test: (p) => p.startsWith('/my-applications'), title: 'Deals' },
  { test: (p) => p.startsWith('/my-bookings'), title: 'Deals' },
  { test: (p) => p.startsWith('/wallet'), title: 'Wallet' },
  { test: (p) => p.startsWith('/monetization'), title: 'Monetization' },
  { test: (p) => p.startsWith('/advertise'), title: 'Advertise' },
  { test: (p) => p.startsWith('/settings'), title: 'Settings' },
  { test: (p) => p.startsWith('/disputes'), title: 'Dispute Centre' },
  { test: (p) => p.startsWith('/live/competitions'), title: 'Stage Competitions' },
  { test: (p) => p.startsWith('/stage/games'), title: 'Stage Game Challenges' },
  { test: (p) => p.startsWith('/vault'), title: 'My Vault' },
  { test: (p) => p.startsWith('/live'), title: 'Live Broadcast' },
  { test: (p) => p.startsWith('/admin'), title: 'Admin' },
  { test: (p) => p.startsWith('/talent/'), title: 'Talent Profile' },
  { test: (p) => p.startsWith('/profile'), title: 'My Profile' },
  { test: (p) => p.startsWith('/help'), title: 'Help & Guides' },
  { test: (p) => p.startsWith('/auth'), title: 'Sign in' },
]

export function getPageTitle(pathname) {
  const match = TITLES.find((entry) => entry.test(pathname))
  return match ? match.title : 'ChombuTar'
}
