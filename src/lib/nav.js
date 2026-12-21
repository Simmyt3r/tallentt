// Path: src/lib/nav.js
import {
  House,
  Compass,
  Store,
  LayoutGrid,
  MessageSquareHeart,
  PlusCircle,
  Briefcase,
  Handshake,
  Wallet as WalletIcon,
  ArrowLeftRight,
  Scale,
  Radio,
  Megaphone,
  CircleHelp,
} from 'lucide-react'

export const NAV_PRIMARY = [
  { to: '/home', icon: House, label: 'Home' },
  { to: '/explore', icon: Compass, label: 'Explore' },
  { to: '/my-hats', icon: Briefcase, label: 'My Hats' },
  { to: '/deals', icon: Handshake, label: 'My Deals' },
  { to: '/live', icon: Radio, label: 'Live' },
  { to: '/create', icon: PlusCircle, label: 'Create' },
]

export const NAV_INTERFACES = [
  { to: '/showroom', icon: Store, label: 'Showroom' },
  { to: '/bento', icon: LayoutGrid, label: 'Bentofield' },
  { to: '/vibes', icon: MessageSquareHeart, label: 'Hits & Vibes' },
]

export const NAV_SECONDARY = [
  { to: '/advertise', icon: Megaphone, label: 'Advertise' },
  { to: '/negotiations', icon: ArrowLeftRight, label: 'Negotiation Center' },
  { to: '/wallet', icon: WalletIcon, label: 'Wallet' },
  { to: '/disputes', icon: Scale, label: 'Dispute Center' },
  { to: '/help', icon: CircleHelp, label: 'Help & Guides' },
]

const TITLES = [
  { test: (p) => p === '/' || p === '/home', title: 'Home' },
  { test: (p) => p.startsWith('/explore'), title: 'Explore' },
  { test: (p) => p === '/bento', title: 'Bentofield' },
  { test: (p) => p.startsWith('/vibes'), title: 'Hits & Vibes' },
  { test: (p) => p.startsWith('/inbox'), title: 'Inbox' },
  { test: (p) => p.startsWith('/chats'), title: 'Associates Chat' },
  { test: (p) => p.startsWith('/messages'), title: 'Bento Chat' },
  { test: (p) => p.startsWith('/negotiations'), title: 'Negotiation Center' },
  { test: (p) => p.startsWith('/notifications'), title: 'Notifications' },
  { test: (p) => p.startsWith('/showroom'), title: 'Showroom' },
  { test: (p) => p.startsWith('/deals'), title: 'My Deals' },
  { test: (p) => p.startsWith('/my-hats'), title: 'My Hats' },
  { test: (p) => p.startsWith('/create'), title: 'Create' },
  { test: (p) => p.startsWith('/my-applications'), title: 'My Deals' },
  { test: (p) => p.startsWith('/my-bookings'), title: 'My Deals' },
  { test: (p) => p.startsWith('/wallet'), title: 'Wallet' },
  { test: (p) => p.startsWith('/settings'), title: 'Settings' },
  { test: (p) => p.startsWith('/disputes'), title: 'Dispute Center' },
  { test: (p) => p.startsWith('/live/competitions'), title: 'Stage Competitions' },
  { test: (p) => p.startsWith('/stage/games'), title: 'Stage Game Challenges' },
  { test: (p) => p.startsWith('/vault'), title: 'My Vault & Hall of Fame' },
  { test: (p) => p.startsWith('/live'), title: 'Live Broadcast' },
  { test: (p) => p.startsWith('/admin'), title: 'Admin' },
  { test: (p) => p.startsWith('/talent/'), title: 'Talent Profile' },
  { test: (p) => p.startsWith('/profile'), title: 'Profile' },
  { test: (p) => p.startsWith('/help'), title: 'Help & Guides' },
  { test: (p) => p.startsWith('/auth'), title: 'Sign in' },
]

export function getPageTitle(pathname) {
  const match = TITLES.find((entry) => entry.test(pathname))
  return match ? match.title : 'ChombuTar'
}
