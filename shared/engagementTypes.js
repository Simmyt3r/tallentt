// Single source of truth for BentoCard Section 2 — Engagement Types.
// Shared between the Create/Edit Hat UI, API normalization, and public redaction.

export const DEFAULT_CARD_STATUS = 'Talent'
export const DEFAULT_ENGAGEMENT_TYPE = 'Paid Booking'

export const ENGAGEMENT_NICHE_MAX = 160
export const ENGAGEMENT_FIELD_MAX = 500

export const CARD_STATUSES = Object.freeze([
  {
    value: 'Talent',
    label: 'Talent',
    meaning: 'I offer my niche',
    nicheHeading: 'Describe your niche',
    nichePlaceholder: 'Enter your niche',
  },
  {
    value: 'Client',
    label: 'Client',
    meaning: 'I need a talent',
    nicheHeading: 'Describe the niche you need',
    nichePlaceholder: 'Enter the niche you need',
  },
])

export const ENGAGEMENT_TYPES = Object.freeze([
  'Paid Booking',
  'Collaboration',
  'Sponsorship',
  'Hire',
  'Volunteer / Exposure',
  'Post a Challenge',
  'Mentorship / Coaching',
  'Audition / Tryout',
  'Workshop / Masterclass',
  'Exhibition / Showcase',
  'Investment / Partnership',
])

const field = (key, label, { multiline = false, placeholder = '', visibility = 'public' } = {}) =>
  Object.freeze({
    key,
    label,
    multiline,
    placeholder: placeholder || `Enter ${label.toLowerCase()}`,
    visibility,
  })

const CATEGORY_SPECS = Object.freeze({
  'Paid Booking': {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when the deal is sealed.',
    steps: [
      'Client: Funds the deal on Chombutar.',
      'Chombutar: Holds the payment and records the deal.',
      'Talent: Does the paid work and delivers it.',
      'Client: Confirms the work was delivered.',
      'Chombutar: Releases the payment to the talent and records the completed deal.',
    ],
    addedBenefit: 'Adds verified review, score, and boost for the next booking.',
    sides: {
      Talent: {
        instructiveText:
          'Describe the paid work you offer for clients to book you, with payment held in Chombutar escrow until delivery.',
        fields: [],
      },
      Client: {
        instructiveText:
          'Describe the paid work you need, your budget, and when you need it done, for talents to apply, with payment held in Chombutar escrow until delivery.',
        fields: [
          field('budget', 'Budget', { visibility: 'private' }),
          field('job_description', 'Job description', { multiline: true }),
          field('deadline', 'Deadline'),
          field('location_remote', 'Location / Remote'),
        ],
      },
    },
  },

  Collaboration: {
    peerOnly: true,
    whenComesIn: 'After interest and negotiation, when both sides agree to collaborate.',
    steps: [
      'First side (Talent or Client): Confirms what they will contribute.',
      'Second side (Talent or Client): Confirms what they will contribute.',
      'Chombutar: Records the agreement, who contributed what, and how benefit will be shared.',
      'Both sides: Do their part of the work together.',
      'Chombutar: Records completion and gives shared proof to both sides.',
    ],
    addedBenefit: 'Adds shared proof and shared score for both sides.',
    sides: {
      Talent: {
        peerNote: 'Collaboration is peer-only: Talent with Talent.',
        instructiveText:
          'Describe your niche and the talent niche you want to collaborate with, what each side will contribute, and how the benefit will be shared, for talents to collaborate with you, with agreement + credit recorded on Chombutar.',
        fields: [
          field('your_niche', 'Your niche', { placeholder: 'Enter your niche' }),
          field('partner_niche', 'Partner niche', { placeholder: 'Enter the talent niche you want to collaborate with' }),
          field('contributions', 'What each side contributes', { multiline: true }),
          field('benefit_sharing', 'How benefit will be shared', {
            multiline: true,
            placeholder: 'Describe how the benefit will be shared after interest',
            visibility: 'private',
          }),
        ],
      },
      Client: {
        peerNote: 'Collaboration is peer-only: Client with Client.',
        instructiveText:
          'Describe your niche and the client niche you want to collaborate with, what each side will contribute, and how the benefit will be shared, for clients to collaborate with you, with agreement + credit recorded on Chombutar.',
        fields: [
          field('your_niche', 'Your niche', { placeholder: 'Enter your niche' }),
          field('partner_niche', 'Partner niche', { placeholder: 'Enter the client niche you want to collaborate with' }),
          field('contributions', 'What each side contributes', { multiline: true }),
          field('benefit_sharing', 'How benefit will be shared', {
            multiline: true,
            placeholder: 'Describe how the benefit will be shared after interest',
            visibility: 'private',
          }),
        ],
      },
    },
  },

  Sponsorship: {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when sponsorship is sealed.',
    steps: [
      'Client (sponsor): Pays the sponsorship on Chombutar.',
      'Chombutar: Holds the sponsorship and records what exposure was promised.',
      'Talent: Delivers the exposure — show, display, mention, as agreed.',
      'Client: Confirms the exposure was delivered.',
      'Chombutar: Releases the sponsorship and records the completed sponsorship.',
    ],
    addedBenefit: 'Adds a verified exposure record for the talent, and a verified sponsor record for the client.',
    sides: {
      Talent: {
        instructiveText:
          'State the amount or support you need, why you need it, and what the sponsor will get, for clients to sponsor you, with sponsorship paid through Chombutar and exposure confirmed.',
        fields: [
          field('amount_needed', 'Amount needed', { visibility: 'private' }),
          field('why_needed', 'Why I need it', { multiline: true }),
          field('sponsor_gets', 'What sponsor gets', { multiline: true }),
          field('duration', 'Duration'),
        ],
      },
      Client: {
        instructiveText:
          'State your sponsorship budget and what exposure you expect in return, for talents to seek your sponsorship, with sponsorship paid through Chombutar and exposure confirmed.',
        fields: [
          field('budget', 'Budget', { visibility: 'private' }),
          field('exposure_wanted', 'What exposure I want', { multiline: true }),
          field('duration', 'Duration'),
          field('brand_company', 'Brand / Company'),
        ],
      },
    },
  },

  Hire: {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when the hire is sealed.',
    steps: [
      'Client: Confirms the hire — role, work type, salary, duration.',
      'Talent: Confirms acceptance of the hire.',
      'Chombutar: Records the hire and keeps the payment record.',
      'Talent: Does the work for the agreed period.',
      'Client: Confirms the work period is complete.',
      'Chombutar: Records the completed hire and work history.',
    ],
    addedBenefit: 'Adds verified work history for the talent and verified hiring record for the client.',
    sides: {
      Talent: {
        instructiveText:
          'Describe the role you want, the work type, and your salary expectation, for clients to hire you, with contract + payment record kept on Chombutar.',
        fields: [
          field('desired_role', 'Desired role'),
          field('employment_type', 'Employment type'),
          field('salary_expectation', 'Salary expectation', { visibility: 'private' }),
          field('open_to_relocation', 'Open to relocation'),
        ],
      },
      Client: {
        instructiveText:
          'Describe the role to fill, the work type, and the salary you offer, for talents to apply, with contract + payment record kept on Chombutar.',
        fields: [
          field('role_to_fill', 'Role to fill'),
          field('employment_type', 'Employment type'),
          field('salary_offered', 'Salary offered', { visibility: 'private' }),
          field('work_location', 'Work location'),
        ],
      },
    },
  },

  'Volunteer / Exposure': {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when the volunteer offer is sealed.',
    steps: [
      'Talent: Confirms the niche offered, what they want to gain, and hours they can give.',
      'Client: Confirms the opportunity, what the volunteer will gain, and how long it lasts.',
      'Chombutar: Records the volunteer agreement.',
      'Talent: Does the volunteer work.',
      'Client: Confirms the work was done.',
      'Chombutar: Issues verified proof of work to the talent.',
    ],
    addedBenefit: 'Adds a verified certificate and proof that the talent can use for future paid work.',
    sides: {
      Talent: {
        instructiveText:
          'Describe the niche you offer, what you want to gain, and the hours you can give, for clients to invite you, with verified proof of work issued on Chombutar.',
        fields: [
          field('what_i_offer', 'What I offer', { multiline: true }),
          field('what_i_want_to_gain', 'What I want to gain', { multiline: true }),
          field('hours_available', 'Hours available'),
        ],
      },
      Client: {
        instructiveText:
          'Describe the opportunity, what the volunteer will gain, and how long it lasts, for talents to volunteer, with verified proof of work issued on Chombutar.',
        fields: [
          field('opportunity_description', 'Opportunity description', { multiline: true }),
          field('volunteer_gains', 'What volunteer gains', { multiline: true }),
          field('duration', 'Duration'),
        ],
      },
    },
  },

  'Post a Challenge': {
    peerOnly: false,
    whenComesIn: 'After the challenge is posted and interest is shown, when the challenge is sealed.',
    steps: [
      'Client: Sets the prize and funds it on Chombutar.',
      'Chombutar: Holds the prize and records the challenge terms.',
      'Talents: Enter and submit their work.',
      'Client: Selects the best entry.',
      'Chombutar: Releases the prize to the winner and records the win.',
    ],
    addedBenefit: 'Adds a verified win for the winner, and a verified challenge host record for the client.',
    sides: {
      Talent: {
        instructiveText:
          'Describe the niche you compete with and link your past work, for clients to select you, with prize held in Chombutar escrow.',
        fields: [
          field('compete_niche', 'Niche I compete with'),
          field('past_wins_portfolio', 'Past wins / Portfolio', { multiline: true }),
        ],
      },
      Client: {
        instructiveText:
          'Describe the task, set the prize, deadline, and how entries will be judged, for talents to enter your challenge, with prize held in Chombutar escrow.',
        fields: [
          field('challenge_title', 'Challenge title'),
          field('description', 'Description', { multiline: true }),
          field('prize', 'Prize', { visibility: 'private' }),
          field('deadline', 'Deadline'),
          field('judging_criteria', 'Judging criteria', { multiline: true }),
          field('winners_count', 'Winners count'),
          field('who_can_join', 'Who can join'),
        ],
      },
    },
  },

  'Mentorship / Coaching': {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when mentorship is sealed.',
    steps: [
      'Client (learner): Books the sessions on Chombutar.',
      'Chombutar: Holds the session payment and records the booking.',
      'Talent (mentor): Teaches the sessions.',
      'Client: Confirms the sessions were held.',
      'Chombutar: Releases payment and records the mentorship.',
    ],
    addedBenefit: 'Adds mentor rating and repeat-booking benefit for the mentor, and a verified learning record for the learner.',
    sides: {
      Talent: {
        instructiveText:
          'Describe what you teach and your price per session, for clients to book you, with sessions booked + paid through Chombutar.',
        fields: [
          field('what_i_teach', 'What I teach', { multiline: true }),
          field('price_per_session', 'Price per session', { visibility: 'private' }),
          field('session_type', 'Session type'),
        ],
      },
      Client: {
        instructiveText:
          'Describe what you want to learn, your current level, and your budget per session, for talents to mentor you, with sessions booked + paid through Chombutar.',
        fields: [
          field('what_i_want_to_learn', 'What I want to learn', { multiline: true }),
          field('current_level', 'Current level'),
          field('budget_per_session', 'Budget per session', { visibility: 'private' }),
          field('preferred_schedule', 'Preferred schedule'),
        ],
      },
    },
  },

  'Audition / Tryout': {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when the audition is sealed.',
    steps: [
      'Client: Confirms the audition — date, venue, requirements.',
      'Talent: Confirms attendance for the audition.',
      'Chombutar: Records the audition and organises the applicants.',
      'Talent: Attends and presents their niche.',
      'Client: Confirms who was selected.',
      'Chombutar: Records the audition outcome.',
    ],
    addedBenefit: 'Adds verified audition history for the talent, and verified audition host record for the client.',
    sides: {
      Talent: {
        instructiveText:
          'Describe your audition niche, experience, and link your portfolio or showreel, for clients to select you, with audition listed + verified on Chombutar.',
        fields: [
          field('audition_niche', 'Audition niche'),
          field('experience', 'Experience', { multiline: true }),
          field('portfolio_showreel', 'Portfolio / Showreel'),
        ],
      },
      Client: {
        instructiveText:
          'Describe the audition, its date and venue, and what applicants must meet, for talents to audition, with audition listed + verified on Chombutar.',
        fields: [
          field('audition_type', 'Audition type'),
          field('date_and_venue', 'Date & Venue'),
          field('requirements', 'Requirements', { multiline: true }),
          field('is_it_paid', 'Is it paid?'),
        ],
      },
    },
  },

  'Workshop / Masterclass': {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when the workshop is sealed.',
    steps: [
      'Clients (learners): Reserve seats on Chombutar.',
      'Chombutar: Holds ticket payments and records bookings.',
      'Talent (teacher): Teaches the workshop.',
      'Clients: Confirm attendance.',
      'Chombutar: Releases ticket payments and records the workshop.',
    ],
    addedBenefit: 'Adds verified teacher record and repeat-student benefit for the teacher, and verified attendance for learners.',
    sides: {
      Talent: {
        instructiveText:
          'Describe the topic you teach, the date, location, ticket price, and seats, for clients to reserve a seat, with tickets sold through Chombutar.',
        fields: [
          field('topic_i_teach', 'Topic I teach'),
          field('date', 'Date'),
          field('location_online', 'Location / Online'),
          field('ticket_price', 'Ticket price', { visibility: 'private' }),
          field('max_seats', 'Max seats'),
        ],
      },
      Client: {
        instructiveText:
          'Describe the topic you want, preferred date, location, and budget, for talents to teach you, with tickets booked through Chombutar.',
        fields: [
          field('topic_i_want', 'Topic I want'),
          field('preferred_date', 'Preferred date'),
          field('location_preference', 'Location preference'),
          field('budget', 'Budget', { visibility: 'private' }),
          field('seats_needed', 'Seats needed'),
        ],
      },
    },
  },

  'Exhibition / Showcase': {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when the showcase is sealed.',
    steps: [
      'Talent: Confirms what will be displayed and the booth fee.',
      'Client: Confirms the event, date, venue, and booth.',
      'Chombutar: Books the booth and records the showcase.',
      'Talent: Displays the work at the event.',
      'Client: Confirms the display took place.',
      'Chombutar: Records the completed showcase and issues exposure proof.',
    ],
    addedBenefit: 'Adds verified exhibitor history for the talent, and verified event host record for the client.',
    sides: {
      Talent: {
        instructiveText:
          'Describe what you will display and the fee you can pay, for clients to invite you to showcase, with booth booked through Chombutar.',
        fields: [
          field('what_i_will_display', 'What I will display', { multiline: true }),
          field('event_type_preference', 'Event type preference'),
          field('booth_fee_can_pay', 'Booth fee I can pay', { visibility: 'private' }),
        ],
      },
      Client: {
        instructiveText:
          'Describe your event, date, venue, and the fee for talents to join, for talents to showcase at your event, with booths booked through Chombutar.',
        fields: [
          field('event_name', 'Event name'),
          field('event_date', 'Event date'),
          field('venue', 'Venue'),
          field('booth_slot_fee', 'Booth / Slot fee', { visibility: 'private' }),
          field('what_talents_will_display', 'What talents will display', { multiline: true }),
        ],
      },
    },
  },

  'Investment / Partnership': {
    peerOnly: false,
    whenComesIn: 'After interest and negotiation, when the investment is sealed.',
    steps: [
      'Client (investor): Confirms the investment amount and what they will provide.',
      'Talent: Confirms what they need and what the investor will get.',
      'Chombutar: Documents the deal and the milestones.',
      'Client: Funds the first milestone on Chombutar.',
      'Chombutar: Holds the milestone payment and tracks it.',
      'Talent: Delivers the milestone.',
      'Client: Confirms the milestone.',
      'Chombutar: Releases the milestone payment and records it, repeating for each milestone.',
    ],
    addedBenefit: 'Adds verified funding history for the talent, and verified investor record for the client.',
    sides: {
      Talent: {
        instructiveText:
          'State what you need, the amount, and what the investor will get, for clients to invest in you, with deal + milestones documented on Chombutar.',
        fields: [
          field('what_i_need', 'What I need', { multiline: true }),
          field('amount_needed', 'Amount needed', { visibility: 'private' }),
          field('what_investor_gets', 'What investor gets', { multiline: true, visibility: 'private' }),
          field('duration', 'Duration'),
        ],
      },
      Client: {
        instructiveText:
          'State your investment budget, what you will provide, and the return you expect, for talents to seek your investment, with deal + milestones documented on Chombutar.',
        fields: [
          field('investment_budget', 'Investment budget', { visibility: 'private' }),
          field('what_i_provide', 'What I provide', { multiline: true }),
          field('what_return_i_expect', 'What return I expect', { multiline: true, visibility: 'private' }),
          field('duration', 'Duration'),
        ],
      },
    },
  },
})

export function normalizeCardStatus(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase()
    if (trimmed === 'client') return 'Client'
    if (trimmed === 'talent') return 'Talent'
  }
  return DEFAULT_CARD_STATUS
}

export function normalizeEngagementType(value) {
  if (typeof value === 'string') {
    const found = ENGAGEMENT_TYPES.find((t) => t.toLowerCase() === value.trim().toLowerCase())
    if (found) return found
  }
  return DEFAULT_ENGAGEMENT_TYPE
}

export const MEDIA_REQUIRED_ENGAGEMENT_TYPES = new Set([
  'Paid Booking',
  'Audition / Tryout',
  'Exhibition / Showcase',
])

export function requiresMediaForEngagement(statusOrRole, type) {
  const safeStatus = normalizeCardStatus(statusOrRole)
  if (safeStatus !== 'Talent') return false
  return MEDIA_REQUIRED_ENGAGEMENT_TYPES.has(normalizeEngagementType(type))
}

export const NO_PRICING_ENGAGEMENT_TYPES = new Set([
  'Volunteer / Exposure',
  'Collaboration',
  'Audition / Tryout',
])

export const FIXED_ONLY_ENGAGEMENT_TYPES = new Set([
  'Post a Challenge',
  'Workshop / Masterclass',
  'Exhibition / Showcase',
])

export function requiresPricingForEngagement(type) {
  return !NO_PRICING_ENGAGEMENT_TYPES.has(normalizeEngagementType(type))
}

export function allowsPriceRangeForEngagement(type) {
  const safeType = normalizeEngagementType(type)
  return requiresPricingForEngagement(safeType) && !FIXED_ONLY_ENGAGEMENT_TYPES.has(safeType)
}

export function getEngagementSpec(status, type) {
  const safeStatus = normalizeCardStatus(status)
  const safeType = normalizeEngagementType(type)
  const statusMeta = CARD_STATUSES.find((s) => s.value === safeStatus) || CARD_STATUSES[0]
  const category = CATEGORY_SPECS[safeType]
  const side = category.sides[safeStatus]
  return {
    status: safeStatus,
    statusMeaning: statusMeta.meaning,
    nicheHeading: statusMeta.nicheHeading,
    nichePlaceholder: statusMeta.nichePlaceholder,
    type: safeType,
    mediaRequired: requiresMediaForEngagement(safeStatus, safeType),
    priceRequired: requiresPricingForEngagement(safeType),
    allowPriceRange: allowsPriceRangeForEngagement(safeType),
    peerOnly: category.peerOnly,
    peerNote: side.peerNote || '',
    instructiveText: side.instructiveText,
    fields: side.fields,
    chombutarStage: {
      whenComesIn: category.whenComesIn,
      steps: category.steps,
      addedBenefit: category.addedBenefit,
    },
  }
}

export function emptyEngagementFields(status, type) {
  const spec = getEngagementSpec(status, type)
  const out = {}
  for (const item of spec.fields) out[item.key] = ''
  return out
}

export function sanitizeEngagementFields(status, type, rawFields) {
  const spec = getEngagementSpec(status, type)
  const source = rawFields && typeof rawFields === 'object' && !Array.isArray(rawFields) ? rawFields : {}
  const out = {}
  for (const item of spec.fields) {
    const raw = source[item.key]
    if (raw == null) continue
    const clean = String(raw).trim().slice(0, ENGAGEMENT_FIELD_MAX)
    if (clean) out[item.key] = clean
  }
  return out
}

export function hydrateEngagementFields(status, type, rawFields) {
  const base = emptyEngagementFields(status, type)
  const source = rawFields && typeof rawFields === 'object' && !Array.isArray(rawFields) ? rawFields : {}
  for (const key of Object.keys(base)) {
    if (source[key] != null) base[key] = String(source[key]).slice(0, ENGAGEMENT_FIELD_MAX)
  }
  return base
}

export function statusForHatRole(role) {
  return String(role || '').trim().toLowerCase() === 'client' ? 'Client' : 'Talent'
}

export function hatRoleForStatus(status) {
  return normalizeCardStatus(status) === 'Client' ? 'client' : 'talent'
}

export function normalizeEngagementPayload(body = {}, { role = null } = {}) {
  const hasStatus = body.engagement_status != null && body.engagement_status !== ''
  if (hasStatus && !['talent', 'client'].includes(String(body.engagement_status).trim().toLowerCase())) {
    return { ok: false, error: 'Select Talent or Client for Card Status / Type.' }
  }
  const hasType = body.engagement_type != null && body.engagement_type !== ''
  if (hasType && !ENGAGEMENT_TYPES.some((t) => t.toLowerCase() === String(body.engagement_type).trim().toLowerCase())) {
    return { ok: false, error: 'Choose a valid Engagement Type.' }
  }
  const expectedStatus = role === 'talent' || role === 'client' ? statusForHatRole(role) : null
  if (expectedStatus && hasStatus && normalizeCardStatus(body.engagement_status) !== expectedStatus) {
    return {
      ok: false,
      error: `Card Status / Type must stay in ${expectedStatus} mode for a ${expectedStatus} Hat.`,
    }
  }
  const status = expectedStatus || normalizeCardStatus(body.engagement_status)
  const type = normalizeEngagementType(body.engagement_type)
  const rawNiche = body.engagement_niche == null ? '' : String(body.engagement_niche).trim()
  if (rawNiche.length > ENGAGEMENT_NICHE_MAX) {
    return { ok: false, error: `Keep niche to ${ENGAGEMENT_NICHE_MAX} characters or fewer.` }
  }
  if (body.engagement_fields != null && (typeof body.engagement_fields !== 'object' || Array.isArray(body.engagement_fields))) {
    return { ok: false, error: 'Engagement fields must be an object.' }
  }
  const spec = getEngagementSpec(status, type)
  const source = body.engagement_fields || {}
  const fields = {}
  for (const item of spec.fields) {
    if (source[item.key] == null) continue
    const val = String(source[item.key]).trim()
    if (val.length > ENGAGEMENT_FIELD_MAX) {
      return { ok: false, error: `Keep ${item.label} to ${ENGAGEMENT_FIELD_MAX} characters or fewer.` }
    }
    if (val) fields[item.key] = val
  }
  return {
    ok: true,
    value: {
      engagement_status: status,
      engagement_type: type,
      engagement_niche: rawNiche || null,
      engagement_fields: fields,
    },
  }
}

export function publicEngagementSummary(hat) {
  if (!hat) return null
  const status = hat.role === 'client' || hat.role === 'talent'
    ? statusForHatRole(hat.role)
    : normalizeCardStatus(hat.engagement_status)
  const type = normalizeEngagementType(hat.engagement_type)
  const spec = getEngagementSpec(status, type)
  const rawFields = hat.engagement_fields && typeof hat.engagement_fields === 'object' ? hat.engagement_fields : {}
  const publicFields = []
  for (const item of spec.fields) {
    if (item.visibility !== 'public') continue
    const val = rawFields[item.key] ? String(rawFields[item.key]).trim() : ''
    if (val) publicFields.push({ key: item.key, label: item.label, value: val })
  }
  const niche = hat.engagement_niche ? String(hat.engagement_niche).trim() : ''
  if (!niche && publicFields.length === 0 && !hat.engagement_type) return null
  return {
    status,
    type,
    niche,
    peerOnly: spec.peerOnly,
    peerNote: spec.peerNote,
    instructiveText: spec.instructiveText,
    fields: publicFields,
  }
}
