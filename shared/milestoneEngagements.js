import { ENGAGEMENT_TYPES } from './engagementTypes.js'

const DESCRIPTIONS = Object.freeze({
  'Paid Booking': 'completed paid booking escrow',
  Collaboration: 'completed shared agreement',
  Sponsorship: 'settled support transfer or escrow',
  Hire: 'accepted employment with confirmed salary',
  'Volunteer / Exposure': 'completed volunteer record',
  'Post a Challenge': 'completed challenge payout',
  'Mentorship / Coaching': 'completed coaching session',
  'Audition / Tryout': 'verified audition record',
  'Workshop / Masterclass': 'completed workshop booking',
  'Exhibition / Showcase': 'completed showcase booking',
  'Investment / Partnership': 'completed milestone deal',
})

export function canonicalSealVerb(engagementOrVerb) {
  const clean = String(engagementOrVerb || '').trim().toLowerCase()
  if (clean === 'hire') return 'Hire'
  if (clean === 'sponsor' || clean === 'sponsorship') return 'Sponsor'
  return 'Collab'
}

export function engagementFromVerbParam(param) {
  const clean = String(param || '').trim()
  if (!clean) return ENGAGEMENT_TYPES[0]
  const exact = ENGAGEMENT_TYPES.find((item) => item.toLowerCase() === clean.toLowerCase())
  if (exact) return exact
  if (clean.toLowerCase() === 'collab') return 'Collaboration'
  if (clean.toLowerCase() === 'sponsor') return 'Sponsorship'
  if (clean.toLowerCase() === 'hire') return 'Hire'
  return ENGAGEMENT_TYPES[0]
}

export const MILESTONE_ENGAGEMENT_OPTIONS = Object.freeze(
  ENGAGEMENT_TYPES.map((value) => ({
    value,
    sealVerb: canonicalSealVerb(value),
    label: `${value} · ${DESCRIPTIONS[value] || 'verified engagement record'}`,
  }))
)

export function isSupportedMilestoneInput(value) {
  const clean = String(value || '').trim().toLowerCase()
  return ['collab', 'hire', 'sponsor'].includes(clean) ||
    ENGAGEMENT_TYPES.some((item) => item.toLowerCase() === clean)
}

export function sourceMatchesEngagement(item, selectedEngagement) {
  if (!item || !selectedEngagement) return false
  if (selectedEngagement === 'Hire') {
    return item.engagement_type === 'Hire' || item.verb === 'Hire'
  }
  if (selectedEngagement === 'Sponsorship') {
    return item.engagement_type === 'Sponsorship' || item.verb === 'Sponsor'
  }
  if (item.engagement_type) {
    return item.engagement_type.toLowerCase() === selectedEngagement.toLowerCase()
  }
  return item.verb === 'Collab' && (selectedEngagement === 'Collaboration' || selectedEngagement === 'Paid Booking')
}
