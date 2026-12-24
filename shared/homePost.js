/**
 * Shared rules for ChombuTar Home posts and route-aware dynamic navigation.
 */

export const HOME_VIDEO_PREVIEW_SECONDS = 5
export const HOME_NICHE_MAX = 80
export const HOME_CAPTION_MAX = 1000
export const HOME_POST_MAX_MEDIA = 12

/**
 * Normalize a subscriber's entered niche title and enforce the automatic
 * "Talented " prefix without double-prefixing.
 * Example: "Fashion Design" -> "Talented Fashion Design"
 * Example: "talented music production" -> "Talented music production"
 */
export function normalizeNicheInput(raw = '') {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^(talented\s+)+/i, '')
    .trim()
    .slice(0, HOME_NICHE_MAX)
}

export function formatTalentedNiche(raw = '') {
  const cleaned = normalizeNicheInput(raw)
  if (!cleaned) return ''
  return `Talented ${cleaned}`
}

/**
 * Resolve the active navigation context from the current route pathname.
 * Drives both mobile BottomNav and desktop Sidebar/header controls.
 */
export function resolveNavContext(pathname = '') {
  const path = String(pathname || '/').toLowerCase()
  if (path === '/' || path === '/home' || path.startsWith('/home/')) return 'home'
  if (path.startsWith('/showroom')) return 'showroom'
  if (path.startsWith('/bento') || path.startsWith('/create')) return 'bentofield'
  if (path.startsWith('/vibes')) return 'vibes'
  return 'explore_utility'
}

export function canCreateInContext(context) {
  return context === 'home' || context === 'showroom' || context === 'bentofield'
}
