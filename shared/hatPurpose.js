import { normalizeEngagementType, statusForHatRole } from './engagementTypes.js'

export const HAT_PURPOSE_MAX = 120

export const HAT_REACTIONS = Object.freeze([
  { key: 'like', emoji: '👍', label: 'Like', activeColor: '#0A13E6', activeBg: '#EEF2FF' },
  { key: 'love', emoji: '❤️', label: 'Love', activeColor: '#E11D48', activeBg: '#FFF1F2' },
  { key: 'fire', emoji: '🔥', label: 'Fire', activeColor: '#EA580C', activeBg: '#FFF7ED' },
  { key: 'clap', emoji: '👏', label: 'Clap', activeColor: '#047857', activeBg: '#ECFDF5' },
  { key: 'sparkle', emoji: '✨', label: 'Inspire', activeColor: '#9333EA', activeBg: '#FAF5FF' },
])

export const HAT_REACTION_KEYS = new Set(HAT_REACTIONS.map((item) => item.key))

export function normalizeHatReaction(value) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return HAT_REACTION_KEYS.has(normalized) ? normalized : null
}

function truncatePurpose(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (clean.length <= HAT_PURPOSE_MAX) return clean
  return `${clean.slice(0, HAT_PURPOSE_MAX - 1).trimEnd()}…`
}

function extractNicheDescription(hat) {
  const direct = String(hat?.engagement_niche || '').trim()
  if (direct) return direct
  const title = String(hat?.hat_title || '').trim()
  const hatName = String(hat?.hat_name || '').trim()
  if (title && title.toLowerCase() !== hatName.toLowerCase()) return title
  const fields = hat?.engagement_fields && typeof hat.engagement_fields === 'object' ? hat.engagement_fields : {}
  const candidate = [
    fields.desired_role,
    fields.role_to_fill,
    fields.topic_i_teach,
    fields.topic_i_want,
    fields.challenge_title,
    fields.event_name,
    fields.audition_niche,
    fields.your_niche,
    fields.what_i_teach,
    fields.what_i_want_to_learn,
  ].find((value) => typeof value === 'string' && value.trim())
  if (candidate) return candidate.trim()
  return title || String(hat?.category || '').trim()
}

export function autoCraftHatPurpose(hat) {
  if (!hat) return 'Service listing'
  const isClient = (hat.role === 'client' || hat.role === 'talent')
    ? statusForHatRole(hat.role) === 'Client'
    : String(hat.engagement_status || '').trim().toLowerCase() === 'client'
  const type = normalizeEngagementType(hat.engagement_type)
  const rawNiche = extractNicheDescription(hat).replace(/[.!?]+$/, '').trim()
  const niche = rawNiche || 'Specialist Services'

  switch (type) {
    case 'Paid Booking':
      return truncatePurpose(
        isClient
          ? (/^seeking\b|^hiring\b|^need\b/i.test(niche) ? niche : `Hiring for ${niche}`)
          : (/^book\b/i.test(niche) ? niche : `Book ${niche}`),
      )
    case 'Collaboration':
      return truncatePurpose(/^collab/i.test(niche) ? niche : `Collab on ${niche}`)
    case 'Sponsorship':
      return truncatePurpose(isClient ? `Sponsoring ${niche}` : `Sponsorship for ${niche}`)
    case 'Hire':
      return truncatePurpose(isClient ? `Hiring: ${niche}` : `Available for ${niche} Hire`)
    case 'Volunteer / Exposure':
      return truncatePurpose(isClient ? `Volunteer Opportunity: ${niche}` : `Volunteering for ${niche}`)
    case 'Post a Challenge':
      return truncatePurpose(isClient ? `Challenge: ${niche}` : `Challenge Entry: ${niche}`)
    case 'Mentorship / Coaching':
      return truncatePurpose(isClient ? `Seeking Mentor: ${niche}` : `Mentorship in ${niche}`)
    case 'Audition / Tryout':
      return truncatePurpose(isClient ? `Audition Call: ${niche}` : `Auditioning for ${niche}`)
    case 'Workshop / Masterclass':
      return truncatePurpose(isClient ? `Workshop Request: ${niche}` : `Workshop: ${niche}`)
    case 'Exhibition / Showcase':
      return truncatePurpose(isClient ? `Showcase Opportunity: ${niche}` : `Showcasing ${niche}`)
    case 'Investment / Partnership':
      return truncatePurpose(isClient ? `Investing in ${niche}` : `Partnership for ${niche}`)
    default:
      return truncatePurpose(`${type}: ${niche}`)
  }
}

export function craftHatPurpose(hat) {
  const custom = typeof hat?.card_purpose === 'string' ? hat.card_purpose.trim() : ''
  if (custom) return truncatePurpose(custom)
  return autoCraftHatPurpose(hat)
}
