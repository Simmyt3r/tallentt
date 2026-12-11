// Path: src/lib/hatForm.js
//
// Pure (no React, no DOM) model for the Create/Edit Hat form: option lists,
// role-aware copy, money parsing/formatting, validation, and the mapping
// between form state <-> the existing Hat API shape (api/hats/*).
//
// Nothing here talks to the network. Field names on the API side are the
// existing ones — this file only decides how the form presents them:
//
//   priceMode 'fixed' -> price_type 'fixed', rate, price_negotiable false
//   priceMode 'range' -> price_type 'range', price_min/max, price_negotiable true
//
// Range is a real minimum-to-maximum amount. It automatically uses the
// existing offer/negotiation flow; there is no separate Negotiable price mode.
//
// Limits marked "keep in sync" mirror api/_lib/hatFields.js.
import {
  DEFAULT_CARD_STATUS,
  DEFAULT_ENGAGEMENT_TYPE,
  ENGAGEMENT_FIELD_MAX,
  ENGAGEMENT_NICHE_MAX,
  allowsPriceRangeForEngagement,
  emptyEngagementFields,
  getEngagementSpec,
  hydrateEngagementFields,
  normalizeCardStatus,
  normalizeEngagementType,
  publicEngagementSummary,
  requiresPricingForEngagement,
  sanitizeEngagementFields,
  statusForHatRole,
} from '../../shared/engagementTypes.js'

export const COUNTRIES = [
  { name: 'Nigeria', flag: '🇳🇬', currency: 'NGN' },
  { name: 'Ghana', flag: '🇬🇭', currency: 'GHS' },
  { name: 'Kenya', flag: '🇰🇪', currency: 'KES' },
  { name: 'South Africa', flag: '🇿🇦', currency: 'ZAR' },
  { name: 'United States', flag: '🇺🇸', currency: 'USD' },
  { name: 'United Kingdom', flag: '🇬🇧', currency: 'GBP' },
]

export const HAT_TYPES = ['Full-time', 'Part-time', 'Freelance', 'Contract', 'One-Off'] // keep in sync
export const INACTIVE_SCHEDULE_MODES = ['Full-time', 'Contract', 'One-Off']

export function isScheduleActiveForMode(hatType) {
  return !INACTIVE_SCHEDULE_MODES.includes(hatType)
}

export function inactiveScheduleNote(hatType) {
  if (hatType === 'Full-time') return 'Schedule is inactive for Full-time engagement type — standard full-time commitment applies.'
  if (hatType === 'Contract') return 'Schedule is inactive for Contract engagement type — schedule follows contract terms.'
  if (hatType === 'One-Off') return 'Schedule is inactive for One-Off engagement type — single engagement with no weekly schedule.'
  return `Schedule is inactive for ${hatType} engagement type.`
}

export const HIRING_DURATIONS = [
  '1 month',
  '3 months',
  '6 months',
  '1 year',
  '1 year (renewable)',
  'Permanent job',
] // keep in sync
export const DELIVERY_MODES = ['Physical', 'Remote', 'Hybrid'] // keep in sync

// Stored values stay Physical / Remote / Hybrid; only the wording changes.
export const DELIVERY_OPTIONS = [
  { value: 'Physical', label: 'On-site', hint: 'In person' },
  { value: 'Remote', label: 'Remote', hint: 'Online' },
  { value: 'Hybrid', label: 'Either', hint: 'On-site or remote' },
]

export const RATE_UNITS = [
  { value: 'hr', label: 'Per hour', short: '/hr' },
  { value: 'day', label: 'Per day', short: '/day' },
  { value: 'week', label: 'Per week', short: '/week' },
  { value: 'month', label: 'Per month', short: '/month' },
  { value: 'year', label: 'Per year', short: '/year' },
  { value: 'custom', label: 'Custom…', short: '' },
]

export const RATE_UNITS_BY_MODE = Object.freeze({
  'Full-time': ['month', 'year'],
  'Part-time': ['hr', 'day', 'week', 'month'],
  Freelance: ['hr', 'day', 'week', 'month', 'custom'],
  Contract: ['week', 'month', 'year', 'custom'],
  'One-Off': ['hr', 'day', 'custom'],
})

export function allowedRateUnitsForMode(hatType) {
  const allowed = RATE_UNITS_BY_MODE[hatType]
  if (!allowed) return RATE_UNITS
  return RATE_UNITS.filter((u) => allowed.includes(u.value))
}

export function syncRateUnitForMode(hatType, currentUnit) {
  const allowed = RATE_UNITS_BY_MODE[hatType]
  if (!allowed || allowed.length === 0) return currentUnit || 'hr'
  return allowed.includes(currentUnit) ? currentUnit : allowed[0]
}

export function pricingSyncForNiche(engagementType) {
  const type = normalizeEngagementType(engagementType)
  const priceActive = requiresPricingForEngagement(type)
  const priceTypeActive = allowsPriceRangeForEngagement(type)
  return {
    type,
    priceActive,
    priceTypeActive,
  }
}

export const PRICE_MODES = [
  { value: 'fixed', label: 'Fixed', hint: 'One set price' },
  { value: 'range', label: 'Range', hint: 'From a minimum to a maximum' },
]

export const WEEKDAYS = [
  { value: 'mon', label: 'Monday', short: 'Mon' },
  { value: 'tue', label: 'Tuesday', short: 'Tue' },
  { value: 'wed', label: 'Wednesday', short: 'Wed' },
  { value: 'thu', label: 'Thursday', short: 'Thu' },
  { value: 'fri', label: 'Friday', short: 'Fri' },
  { value: 'sat', label: 'Saturday', short: 'Sat' },
  { value: 'sun', label: 'Sunday', short: 'Sun' },
]

export const ALL_WEEKDAYS = WEEKDAYS.map((day) => day.value)

export function normalizeAvailableDays(days) {
  if (!Array.isArray(days)) return [...ALL_WEEKDAYS]
  const selected = new Set(days)
  return ALL_WEEKDAYS.filter((day) => selected.has(day))
}

export function formatAvailableDays(days) {
  const selected = normalizeAvailableDays(days)
  if (!selected.length) return ''
  const labels = new Map(WEEKDAYS.map((day) => [day.value, day.short]))
  if (selected.length === 7) return 'Mon–Sun'

  const indexes = selected.map((day) => ALL_WEEKDAYS.indexOf(day))
  const contiguous = indexes.every((value, index) => index === 0 || value === indexes[index - 1] + 1)
  if (contiguous && selected.length >= 2) {
    return `${labels.get(selected[0])}–${labels.get(selected[selected.length - 1])}`
  }
  return selected.map((day) => labels.get(day)).join(', ')
}

// Fallback shown until /api/hats?categories=1 responds — the database's
// categories table is the source of truth (see db/patch-hats-v2.sql).
export const DEFAULT_CATEGORIES = [
  'Beauty & Grooming',
  'Fashion & Styling',
  'Photography & Videography',
  'Music & Audio',
  'Performing Arts & Entertainment',
  'Visual Arts, Design & Crafts',
  'Modeling & Acting',
  'Food & Catering',
  'Events & Hospitality',
  'Health, Wellness & Fitness',
  'Home Services & Skilled Trades',
  'Tech & Digital Services',
  'Business, Admin & Professional Services',
  'Education & Training',
]

export const OTHER_CATEGORY = '__other__'

export const HAT_TITLE_MAX = 80 // keep in sync
// The description is stored in hats.motto, which the database caps at 80.
export const HAT_DESCRIPTION_MAX = 80 // keep in sync
// hats.hat_name — a short nickname for the listing, shown as the feed
// card's headline. Separate question from Title; capped shorter since it's
// meant to read as a headline, not a sentence.
export const HAT_NAME_MAX = 60 // keep in sync
export const CUSTOM_UNIT_MAX = 24
export const CUSTOM_CATEGORY_MIN = 2
export const CUSTOM_CATEGORY_MAX = 40
export const MAX_PRICE = 2_000_000_000 // keep in sync (32-bit INT columns)

/* ── Role ────────────────────────────────────────────────────────────── */

// hats.role is talent | client (dual is an account role, not a hat role).
export function normalizeHatRole(role) {
  return role === 'client' ? 'client' : 'talent'
}

/**
 * Which role a NEW hat is created under, derived from the signed-in account.
 * Talent/client accounts have no choice; only dual accounts do. The server
 * re-checks this (api/_lib/hatFields.js resolveHatRole) — this only decides
 * what the form shows.
 */
export function deriveNewHatRole(accountRole, chosenRole = 'talent') {
  if (accountRole === 'talent' || accountRole === 'client') return { role: accountRole, canChoose: false }
  return { role: normalizeHatRole(chosenRole), canChoose: accountRole === 'dual' }
}

export function roleCopy(role) {
  if (normalizeHatRole(role) === 'client') {
    return {
      role: 'client',
      listingLabel: 'Hiring',
      accountLabel: 'Client',
      headerSubtitle: "Tell people who you're looking for",
      nameQuestion: 'Give this listing a name',
      namePlaceholder: 'e.g. Weekend Wedding Package',
      nameHint: 'A short nickname — shown as the headline on your card.',
      titleQuestion: 'Who are you looking for?',
      titlePlaceholder: 'e.g. Wedding photographer',
      titleHint: 'Suggestions come from what talent already offer. Type your own too.',
      descriptionHint: 'What you need: requirements, the outcome you expect, useful conditions.',
      descriptionPlaceholder: 'e.g. Full-day coverage, edited photos within a week',
      requirementsLabel: 'Job requirements',
      requirementsHint: 'Describe the work, qualifications, safety requirements and expected deliverables. Not your tagline.',
      requirementsPlaceholder: 'Describe the job, what you need and what successful delivery means…',
      priceQuestion: 'What is your budget?',
      priceNoun: 'budget',
      fixedLabel: 'Your budget',
      startingLabel: 'Starting budget',
      minLabel: 'Lowest budget',
      maxLabel: 'Highest budget',
      rateUnitLabel: 'Pay unit',
      customUnitLabel: 'Custom pay unit',
      rangeNote: 'Set the lowest and highest budget you are willing to consider.',
      whenQuestion: 'When do you need them?',
      whenHint: 'Choose the days and hours you need this talent or service.',
      openSwitch: 'Open for applications',
      openSwitchHint: 'Turn off if you are not taking applications right now.',
      mediaHint: 'Optional. Add reference images or video if it helps.',
      mediaRequired: false,
    }
  }
  return {
    role: 'talent',
    listingLabel: 'Offering',
    accountLabel: 'Talent',
    headerSubtitle: "Tell people what you're available for",
    nameQuestion: 'Give this listing a name',
    namePlaceholder: 'e.g. Weekend Wedding Package',
    nameHint: 'A short nickname — shown as the headline on your card.',
    titleQuestion: 'What service are you available for?',
    titlePlaceholder: 'e.g. Wedding photographer',
    titleHint: 'Suggestions come from what clients are seeking. Type your own too.',
    descriptionHint: 'What you offer: experience, style, what people can expect.',
    descriptionPlaceholder: 'e.g. Candid, story-led wedding coverage',
    requirementsLabel: 'About this service',
    requirementsHint: 'Describe your experience, what you provide and the deliverables of this particular service.',
    requirementsPlaceholder: 'Describe exactly what you offer under this Hat and your relevant experience…',
    priceQuestion: 'What do you charge?',
    priceNoun: 'price',
    fixedLabel: 'Your price',
    startingLabel: 'Starting price',
    minLabel: 'Lowest price',
    maxLabel: 'Highest price',
    rateUnitLabel: 'Rate unit',
    customUnitLabel: 'Custom rate unit',
    rangeNote: 'Set the lowest and highest price you are willing to accept.',
    whenQuestion: 'When are you available?',
    whenHint: 'Choose the days and hours you can take work.',
    openSwitch: 'Open for bookings',
    openSwitchHint: 'Turn off if you are not taking bookings right now.',
    mediaHint: 'Required for Talent Hats. Show your work.',
    mediaRequired: true,
  }
}

/* ── Money ───────────────────────────────────────────────────────────── */

export function countryByName(name) {
  return COUNTRIES.find((c) => c.name === name) || COUNTRIES[0]
}

/**
 * Turns whatever was typed or pasted into a clean digit string.
 * "₦25,000.50" -> "25000", "  1 200 " -> "1200", "abc" -> "", "007" -> "7".
 * Whole amounts only (the price columns are integers), no sign, no leading
 * zeros, capped at 10 digits (MAX_PRICE has 10).
 */
export function sanitizeMoneyInput(text) {
  const [whole = ''] = String(text ?? '')
    .replace(/[^\d.]/g, '')
    .split('.')
  return whole.replace(/^0+(?=\d)/, '').slice(0, 10)
}

/** True when pasted/typed text carries a minus sign — treated as a rejected negative. */
export function hasNegativeSign(text) {
  return /^\s*[-\u2212\u2013(]/.test(String(text ?? '')) || /[-\u2212]\s*[₦$£]?\s*\d/.test(String(text ?? ''))
}

/** "1234567" -> "1,234,567" (grouping only; no currency symbol). */
export function groupDigits(digits) {
  return String(digits ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Caret index inside `formatted` that sits after `digitCount` digits. */
export function caretForDigitCount(formatted, digitCount) {
  if (digitCount <= 0) return 0
  let seen = 0
  for (let i = 0; i < formatted.length; i += 1) {
    if (/\d/.test(formatted[i])) seen += 1
    if (seen === digitCount) return i + 1
  }
  return formatted.length
}

export function currencySymbol(currency) {
  try {
    const part = new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 })
      .formatToParts(0)
      .find((p) => p.type === 'currency')
    return part?.value || currency
  } catch {
    return currency
  }
}

/** Display formatting only — never feed this back into state. "₦25,000". */
export function formatMoney(value, currency = 'NGN') {
  const n = Number(value)
  if (value === '' || value == null || !Number.isFinite(n)) return ''
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n)
  } catch {
    return `${currency} ${n.toLocaleString('en-US')}`
  }
}

/** "15:00" or "15:00:00" -> "3:00 PM" */
export function formatClock(value) {
  if (!value) return ''
  const [hStr, mStr = '0'] = String(value).split(':')
  let h = Number(hStr)
  const m = Number(mStr)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return ''
  const suffix = h >= 12 ? 'PM' : 'AM'
  h = h % 12 || 12
  return `${h}:${String(m).padStart(2, '0')} ${suffix}`
}

// Same rule as api/_lib/http.js isVerifiedName — used only for the preview tick.
export function isVerifiedName(name) {
  if (!name) return false
  return /\b(Ltd|Plc|Corp|Inc|LLC)\b\.?$/i.test(String(name).trim())
}

/* ── Form state ──────────────────────────────────────────────────────── */

/** Fresh form for Create. Location defaults come from the signed-in profile. */
export function emptyForm(user) {
  const profileCountry = COUNTRIES.find((c) => c.name === user?.country)
  const initialStatus = user?.role === 'client' ? 'Client' : DEFAULT_CARD_STATUS
  return {
    hatName: '',
    title: '',
    category: '',
    customCategory: '',
    description: '',
    requirements: '',
    skills: '',
    hatType: 'Freelance',
    hiringDuration: '',
    verifiedName: '',

    priceMode: 'fixed',
    amount: '',
    priceMin: '',
    priceMax: '',
    rateUnit: 'hr',
    rateUnitCustom: '',
    available: true,
    availableDays: [...ALL_WEEKDAYS],
    flexibleHours: true,
    availableFrom: '',
    availableTo: '',

    countryName: profileCountry ? profileCountry.name : COUNTRIES[0].name,
    city: profileCountry && user?.lga ? String(user.lga) : '',
    deliveryMode: '',

    engagementStatus: initialStatus,
    engagementType: DEFAULT_ENGAGEMENT_TYPE,
    engagementNiche: '',
    engagementFields: emptyEngagementFields(initialStatus, DEFAULT_ENGAGEMENT_TYPE),
  }
}

/** Existing hat (GET /api/hats/:id) -> form state, so Edit shows what's on file. */
export function hydrateForm(hat) {
  const isLegacyRange = hat.price_type === 'range'
  const syncedStatus = hat.role === 'client' || hat.role === 'talent'
    ? statusForHatRole(hat.role)
    : normalizeCardStatus(hat.engagement_status)
  const syncedType = HAT_TYPES.includes(hat.hat_type) ? hat.hat_type : 'Freelance'
  const syncedUnit = RATE_UNITS.some((u) => u.value === hat.rate_unit) ? hat.rate_unit : syncRateUnitForMode(syncedType, 'hr')
  return {
    hatName: hat.hat_name || '',
    title: hat.hat_title || '',
    category: hat.category || '',
    customCategory: '',
    description: hat.motto || '',
    requirements: hat.job_requirements || '',
    skills: (hat.skills || []).join(', '),
    hatType: syncedType,
    hiringDuration: HIRING_DURATIONS.includes(hat.hiring_duration) ? hat.hiring_duration : '',
    verifiedName: hat.verified_name || '',

    priceMode: isLegacyRange || hat.price_negotiable ? 'range' : 'fixed',
    amount: !isLegacyRange && !hat.price_negotiable && hat.rate != null ? String(hat.rate) : '',
    priceMin: isLegacyRange
      ? (hat.price_min != null ? String(hat.price_min) : '')
      : (hat.price_negotiable && hat.rate != null ? String(hat.rate) : ''),
    priceMax: isLegacyRange
      ? (hat.price_max != null ? String(hat.price_max) : '')
      : (hat.price_negotiable && hat.rate != null ? String(hat.rate) : ''),
    rateUnit: syncedUnit,
    rateUnitCustom: hat.rate_unit_custom || '',

    available: Boolean(hat.availability),
    availableDays: normalizeAvailableDays(hat.available_days),
    flexibleHours: !hat.available_from && !hat.available_to,
    availableFrom: hat.available_from ? String(hat.available_from).slice(0, 5) : '',
    availableTo: hat.available_to ? String(hat.available_to).slice(0, 5) : '',

    countryName: countryByName(hat.country).name,
    city: hat.lga || '',
    deliveryMode: DELIVERY_MODES.includes(hat.delivery_mode) ? hat.delivery_mode : '',

    engagementStatus: syncedStatus,
    engagementType: normalizeEngagementType(hat.engagement_type),
    engagementNiche: hat.engagement_niche || '',
    engagementFields: hydrateEngagementFields(
      syncedStatus,
      hat.engagement_type,
      hat.engagement_fields,
    ),
  }
}

export function finalCategory(form) {
  return form.category === OTHER_CATEGORY ? form.customCategory.trim() : form.category
}

export function parseSkills(text) {
  const seen = new Set()
  const out = []
  for (const raw of String(text ?? '').split(',')) {
    const skill = raw.trim()
    const key = skill.toLowerCase()
    if (skill && !seen.has(key)) {
      seen.add(key)
      out.push(skill)
    }
  }
  return out
}

/** Stable string used to decide whether the form has unsaved changes. */
export function formSignature(form, role, mediaSig) {
  return JSON.stringify([form, role, mediaSig])
}

/** ready = ids in display order; pending = uploading/queued/failed items. */
export function mediaSignature(readyIds, pendingCount = 0) {
  return `${readyIds.join(',')}|${pendingCount}`
}

/* ── Validation ──────────────────────────────────────────────────────── */

function amountError(digits, noun, currency) {
  if (digits === '' || digits == null) return `Enter a valid ${noun}.`
  const n = Number(digits)
  if (!Number.isFinite(n)) return `Enter a valid ${noun}.`
  if (n <= 0) return `${noun[0].toUpperCase()}${noun.slice(1)} must be more than zero.`
  if (n > MAX_PRICE) return `Enter ${formatMoney(MAX_PRICE, currency)} or less.`
  return ''
}

/**
 * Returns { fieldKey: message } for everything that would block Publish/Save,
 * in the order the fields appear on the page (object key order).
 * `ctx.media` = { ready, uploading, failed } counts from the media list.
 */
export function validateForm(form, ctx) {
  const errors = {}
  const role = normalizeHatRole(ctx.role)
  const copy = roleCopy(role)
  const currency = countryByName(form.countryName).currency
  const media = ctx.media || { ready: 0, uploading: 0, failed: 0 }
  const engagementSpec = getEngagementSpec(statusForHatRole(role), form.engagementType)
  const mediaRequired = engagementSpec.mediaRequired
  const { priceActive, priceTypeActive } = pricingSyncForNiche(form.engagementType)

  // 1. Basic information
  const description = (form.description || '').trim()
  if (!description) errors.description = 'Enter a short tagline.'
  else if (description.length > HAT_DESCRIPTION_MAX) errors.description = `Keep the tagline to ${HAT_DESCRIPTION_MAX} characters or fewer.`

  // 2. Engagement (Name of hat, Hat type, Location, Niche, Niche description, Category, Engagement type)
  const hatName = (form.hatName || '').trim()
  if (!hatName) errors.hatName = 'Give this listing a name.'
  else if (hatName.length > HAT_NAME_MAX) errors.hatName = `Keep the name to ${HAT_NAME_MAX} characters or fewer.`

  if (!(form.city || '').trim()) errors.city = 'Enter a city or area.'

  const engagementNiche = (form.engagementNiche || '').trim()
  if (!engagementNiche) {
    errors.engagementNiche = engagementSpec.status === 'Client' ? 'Describe the niche you need.' : 'Describe your niche.'
  } else if (engagementNiche.length > ENGAGEMENT_NICHE_MAX) {
    errors.engagementNiche = `Keep your niche to ${ENGAGEMENT_NICHE_MAX} characters or fewer.`
  }

  for (const item of engagementSpec.fields) {
    const val = String(form.engagementFields?.[item.key] || '').trim()
    if (!val) {
      errors[`engagement_${item.key}`] = `Enter ${item.label.toLowerCase()}.`
    } else if (val.length > ENGAGEMENT_FIELD_MAX) {
      errors[`engagement_${item.key}`] = `Keep ${item.label} to ${ENGAGEMENT_FIELD_MAX} characters or fewer.`
    }
  }

  if (!form.category) {
    errors.category = 'Choose a category.'
  } else if (form.category === OTHER_CATEGORY) {
    const custom = (form.customCategory || '').trim()
    if (custom.length < CUSTOM_CATEGORY_MIN) errors.categoryCustom = `Enter a category name (at least ${CUSTOM_CATEGORY_MIN} characters).`
    else if (custom.length > CUSTOM_CATEGORY_MAX) errors.categoryCustom = `Keep the category to ${CUSTOM_CATEGORY_MAX} characters or fewer.`
  }

  if (!HAT_TYPES.includes(form.hatType)) {
    errors.hatType = 'Choose an engagement type.'
  }

  if (role === 'client' && form.hatType !== 'One-Off' && !HIRING_DURATIONS.includes(form.hiringDuration)) {
    errors.hiringDuration = 'Choose how long this hiring is expected to last.'
  }

  if (role === 'client' && form.hiringDuration === 'Permanent job' && ['Freelance', 'Contract'].includes(form.hatType)) {
    errors.hiringDuration = 'Permanent jobs require Full-time or Part-time. Select a limited term instead.'
  }

  // 3. Pricing (synced with Niche & Engagement type)
  if (priceActive) {
    const effectivePriceMode = priceTypeActive && form.priceMode === 'range' ? 'range' : 'fixed'
    if (effectivePriceMode === 'range') {
      const minMsg = amountError(form.priceMin, 'minimum', currency)
      if (minMsg) errors.priceMin = minMsg
      const maxMsg = amountError(form.priceMax, 'maximum', currency)
      if (maxMsg) errors.priceMax = maxMsg
      else if (!minMsg && Number(form.priceMax) < Number(form.priceMin)) {
        errors.priceMax = 'Maximum must be at least the minimum.'
      }
    } else {
      const msg = amountError(form.amount, copy.priceNoun, currency)
      if (msg) errors.amount = msg
    }

    const activeUnit = syncRateUnitForMode(form.hatType, form.rateUnit)
    if (activeUnit === 'custom') {
      const label = (form.rateUnitCustom || '').trim()
      if (!label) errors.rateUnitCustom = 'Enter a label, like “per event”.'
      else if (label.length > CUSTOM_UNIT_MAX) errors.rateUnitCustom = `Keep the label to ${CUSTOM_UNIT_MAX} characters or fewer.`
    }
  }

  // 4. Schedule
  if (isScheduleActiveForMode(form.hatType)) {
    if (!Array.isArray(form.availableDays) || form.availableDays.length === 0) {
      errors.availableDays = 'Choose at least one available day.'
    }

    if (!form.flexibleHours) {
      if (!form.availableFrom) errors.availableFrom = 'Select a start time.'
      if (!form.availableTo) errors.availableTo = 'Select an end time.'
      if (form.availableFrom && form.availableTo && form.availableFrom === form.availableTo) {
        errors.availableTo = "Start and end time can't be the same."
      }
    }
  }

  // 5. Delivery mode
  if (!DELIVERY_MODES.includes(form.deliveryMode)) errors.deliveryMode = 'Choose how this will work.'

  // 7. Media
  if (media.uploading > 0) errors.media = 'Wait for uploads to finish.'
  else if (media.failed > 0) errors.media = 'Retry or remove the files that failed to upload.'
  else if (mediaRequired && media.ready === 0) {
    errors.media = `Add at least one photo, video or audio file for ${engagementSpec.type}.`
  }

  return errors
}

// element id to focus for each error key
export const FIELD_IDS = {
  hatName: 'hat-name',
  category: 'hat-category',
  categoryCustom: 'hat-category',
  description: 'hat-description',
  hatType: 'hat-type',
  hiringDuration: 'hat-hiring-duration',
  engagementNiche: 'hat-engagement-niche',
  media: 'hat-media-add',
  amount: 'hat-amount',
  priceMin: 'hat-price-min',
  priceMax: 'hat-price-max',
  rateUnitCustom: 'hat-rate-unit-custom',
  availableDays: 'hat-available-day-mon',
  availableFrom: 'hat-available-from',
  availableTo: 'hat-available-to',
  deliveryMode: 'hat-delivery-0',
  city: 'hat-city',
}

export function fieldElementId(field) {
  if (FIELD_IDS[field]) return FIELD_IDS[field]
  if (String(field || '').startsWith('engagement_')) {
    return `hat-engagement-field-${field.slice('engagement_'.length)}`
  }
  return ''
}

const SUMMARY_LABELS = {
  hatName: () => 'Name',
  category: () => 'Category',
  categoryCustom: () => 'Category',
  description: () => 'Tagline',
  hatType: () => 'Engagement type',
  hiringDuration: () => 'Hiring duration',
  engagementNiche: () => 'Niche description',
  media: () => 'Media',
  amount: (copy) => (copy.priceNoun === 'budget' ? 'Budget' : 'Price'),
  priceMin: (copy) => (copy.priceNoun === 'budget' ? 'Budget' : 'Price'),
  priceMax: (copy) => (copy.priceNoun === 'budget' ? 'Budget' : 'Price'),
  rateUnitCustom: (copy) => (copy.priceNoun === 'budget' ? 'Budget' : 'Price'),
  availableDays: () => 'Schedule',
  availableFrom: () => 'Schedule',
  availableTo: () => 'Schedule',
  deliveryMode: () => 'Delivery mode',
  city: () => 'Location',
}

/** [{ label, field }] — one row per section, pointing at its first failing field. */
export function summarizeErrors(errors, role) {
  const copy = roleCopy(role)
  const seen = new Set()
  const rows = []
  for (const field of Object.keys(errors)) {
    const label = field.startsWith('engagement_')
      ? 'Engagement details'
      : (SUMMARY_LABELS[field] || (() => field))(copy)
    if (seen.has(label)) continue
    seen.add(label)
    rows.push({ label, field })
  }
  return rows
}

/* ── Payload (form -> existing Hat API) ──────────────────────────────── */

function pricingFields(form) {
  const { priceActive, priceTypeActive } = pricingSyncForNiche(form.engagementType)
  if (!priceActive) {
    return {
      price_type: 'fixed',
      rate: null,
      price_min: null,
      price_max: null,
      rate_unit: null,
      rate_unit_custom: null,
      price_negotiable: false,
    }
  }
  const activeUnit = syncRateUnitForMode(form.hatType, form.rateUnit)
  const effectivePriceMode = priceTypeActive && form.priceMode === 'range' ? 'range' : 'fixed'
  if (effectivePriceMode === 'range') {
    return {
      price_type: 'range',
      price_min: Number(form.priceMin),
      price_max: Number(form.priceMax),
      rate_unit: activeUnit,
      rate_unit_custom: activeUnit === 'custom' ? form.rateUnitCustom.trim() : undefined,
      price_negotiable: true,
    }
  }
  return {
    price_type: 'fixed',
    rate: Number(form.amount),
    rate_unit: activeUnit,
    rate_unit_custom: activeUnit === 'custom' ? form.rateUnitCustom.trim() : undefined,
    price_negotiable: false,
  }
}

/**
 * `mode`: 'create' | 'edit'.
 * `media`: the ordered [{ url, public_id, type, caption }] to save, or null to
 *          leave media untouched (an edit that didn't change media sends none,
 *          so ordinary text edits can never disturb uploaded files).
 * `role` is only sent on create, and the server treats it as a request to be
 * checked against the account, never as authority.
 */
function derivedHatTitle(form) {
  const raw = (form.engagementNiche || '').trim() || (form.title || '').trim() || (form.hatName || '').trim()
  return raw.slice(0, HAT_TITLE_MAX)
}

export function buildPayload(form, { mode, role, media = null }) {
  const country = countryByName(form.countryName)
  const body = {
    hat_name: form.hatName.trim(),
    hat_title: derivedHatTitle(form),
    category: finalCategory(form),
    skills: parseSkills(form.skills),
    hat_type: form.hatType,
    hiring_duration: normalizeHatRole(role) === 'client' && form.hatType !== 'One-Off' ? form.hiringDuration : null,
    delivery_mode: form.deliveryMode,
    country: country.name,
    country_flag: country.flag,
    currency: country.currency,
    lga: form.city.trim(),
    motto: form.description.trim().slice(0, HAT_DESCRIPTION_MAX),
    job_requirements: (form.requirements || '').trim(),
    availability: Boolean(form.available),
    available_days: isScheduleActiveForMode(form.hatType) ? normalizeAvailableDays(form.availableDays) : [...ALL_WEEKDAYS],
    // null clears the daily window on edit; the server keeps "absent" as "unchanged".
    available_from: isScheduleActiveForMode(form.hatType) && !form.flexibleHours ? form.availableFrom || null : null,
    available_to: isScheduleActiveForMode(form.hatType) && !form.flexibleHours ? form.availableTo || null : null,
    engagement_status: statusForHatRole(role),
    engagement_type: normalizeEngagementType(form.engagementType),
    engagement_niche: (form.engagementNiche || '').trim() || null,
    engagement_fields: sanitizeEngagementFields(statusForHatRole(role), form.engagementType, form.engagementFields),
    ...pricingFields(form),
  }
  const verified = form.verifiedName.trim()
  if (mode === 'edit') body.verified_name = verified // '' clears it
  else if (verified) body.verified_name = verified
  if (mode === 'create') body.role = normalizeHatRole(role)
  if (media) body.media = media
  return body
}

/* ── Preview ─────────────────────────────────────────────────────────── */

export function priceLine(form) {
  const { priceActive, priceTypeActive } = pricingSyncForNiche(form.engagementType)
  if (!priceActive) return ''
  const currency = countryByName(form.countryName).currency
  const activeUnit = syncRateUnitForMode(form.hatType, form.rateUnit)
  const unit = activeUnit === 'custom'
    ? form.rateUnitCustom.trim()
    : RATE_UNITS.find((u) => u.value === activeUnit)?.short || ''
  const effectivePriceMode = priceTypeActive && form.priceMode === 'range' ? 'range' : 'fixed'
  if (effectivePriceMode === 'range') {
    const min = formatMoney(form.priceMin, currency)
    const max = formatMoney(form.priceMax, currency)
    if (!min) return ''
    const base = max && form.priceMax !== form.priceMin ? `${min} – ${max}` : min
    return unit ? `${base} ${unit}` : base
  }
  const amount = formatMoney(form.amount, currency)
  if (!amount) return ''
  return unit ? `${amount} ${unit}` : amount
}

export function hoursLine(form) {
  const days = formatAvailableDays(form.availableDays)
  const time = form.flexibleHours
    ? 'Flexible hours'
    : (() => {
        const from = formatClock(form.availableFrom)
        const to = formatClock(form.availableTo)
        if (from && to) return `${from} – ${to}`
        return from || to || ''
      })()
  return [days, time].filter(Boolean).join(' · ')
}

export function buildPreview(form, { role }) {
  const copy = roleCopy(role)
  const syncedStatus = statusForHatRole(role)
  const { priceActive } = pricingSyncForNiche(form.engagementType)
  return {
    role: copy.role,
    listingLabel: copy.listingLabel,
    priceNoun: copy.priceNoun,
    priceRequired: priceActive,
    title: derivedHatTitle(form),
    category: finalCategory(form),
    description: form.description.trim(),
    skills: parseSkills(form.skills),
    hatType: form.hatType,
    hiringDuration: normalizeHatRole(role) === 'client' ? form.hiringDuration : '',
    verified: isVerifiedName(form.verifiedName),
    available: Boolean(form.available),
    openLabel: copy.openSwitch,
    hours: isScheduleActiveForMode(form.hatType) ? hoursLine(form) : '',
    location: form.city.trim(),
    delivery: DELIVERY_OPTIONS.find((o) => o.value === form.deliveryMode)?.label || '',
    price: priceLine(form),
    engagement: publicEngagementSummary({
      engagement_status: syncedStatus,
      engagement_type: form.engagementType,
      engagement_niche: form.engagementNiche,
      engagement_fields: sanitizeEngagementFields(syncedStatus, form.engagementType, form.engagementFields),
    }),
  }
}

/* ── Errors from the network ─────────────────────────────────────────── */

/**
 * Turns a failed save/load into one understandable sentence. Server messages
 * are only shown for 4xx responses (they're written for people); 5xx bodies
 * can carry raw database text, so those get a generic line instead.
 */
export function describeSaveError(err, verb = 'publish') {
  const status = err?.status
  const kept = 'Your information is still here.'
  if (status === 401) {
    return { message: `Your session has expired. Sign in again, then try again. ${kept}`, sessionExpired: true }
  }
  if (!status) {
    return { message: `Couldn't reach ChombuTar. Check your connection and try again. ${kept}`, sessionExpired: false }
  }
  if (status >= 400 && status < 500 && err.message) {
    const detail = /[.!?]$/.test(err.message) ? err.message : `${err.message}.`
    return { message: `Couldn't ${verb} this Hat. ${detail} ${kept}`, sessionExpired: false }
  }
  return { message: `Couldn't ${verb} this Hat. ${kept} Try again.`, sessionExpired: false }
}

export function describeLoadError(err) {
  if (err?.status === 401) return { message: 'Your session has expired. Sign in again to edit this Hat.', sessionExpired: true }
  if (err?.status === 404) return { message: "This Hat doesn't exist any more.", sessionExpired: false }
  if (!err?.status) return { message: "Couldn't reach ChombuTar. Check your connection and try again.", sessionExpired: false }
  return { message: "Couldn't load this Hat. Try again.", sessionExpired: false }
}

export function describeUploadError(err) {
  if (err?.code === 'network' || err instanceof TypeError) return 'Upload interrupted. Check your connection, then retry.'
  return err?.message || 'Upload failed. Try again.'
}