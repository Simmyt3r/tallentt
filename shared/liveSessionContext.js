// Shared Live session context & quick-question builder used by both backend and frontend.

export const PRIVATE_LIVE_EMOJIS = Object.freeze(['🔥', '👏', '❤️', '🙌', '🎤', '✨', '💯', '🤩'])

export const QUICK_TIP_AMOUNTS = Object.freeze([500, 1000, 2500, 5000])

function cleanLine(value, max = 60) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

function currencySymbol(currency) {
  const code = String(currency || 'NGN').toUpperCase()
  if (code === 'NGN') return '₦'
  if (code === 'USD') return '$'
  if (code === 'GBP') return '£'
  if (code === 'EUR') return '€'
  return `${code} `
}

function formatMoney(currency, amount) {
  return `${currencySymbol(currency)}${Number(amount || 0).toLocaleString()}`
}

function formatHatRate(hat) {
  if (!hat) return ''
  const unit = hat.rate_unit === 'custom' ? hat.rate_unit_custom : hat.rate_unit
  const unitSuffix = unit ? `/${unit}` : ''
  if (hat.price_type === 'fixed' && Number(hat.rate) > 0) {
    return `${formatMoney(hat.currency, hat.rate)}${unitSuffix}`
  }
  if (hat.price_type === 'range' && Number(hat.price_min) > 0 && Number(hat.price_max) > 0) {
    return `${formatMoney(hat.currency, hat.price_min)}–${formatMoney(hat.currency, hat.price_max)}${unitSuffix}`
  }
  return ''
}

function pickMatchingHat(stream, hostHats) {
  const activeHats = (Array.isArray(hostHats) ? hostHats : []).filter((hat) => hat && hat.active !== false && hat.role === 'talent')
  if (!activeHats.length) return null
  const category = String(stream?.category || '').trim().toLowerCase()
  const titleWords = String(stream?.title || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3)

  const exactCategory = activeHats.find((hat) => String(hat.category || '').trim().toLowerCase() === category)
  if (exactCategory) return exactCategory

  const partialMatch = activeHats.find((hat) => {
    const hay = `${hat.hat_title || ''} ${hat.category || ''} ${hat.motto || ''}`.toLowerCase()
    return (category && hay.includes(category)) || titleWords.some((w) => hay.includes(w))
  })
  return partialMatch || activeHats[0]
}

function categoryOfferQuestion(category, shortTitle) {
  const lower = category.toLowerCase()
  if (lower.includes('music') || lower.includes('audio')) {
    return `Are you taking bookings for ${category} work like "${shortTitle}"?`
  }
  if (lower.includes('photo') || lower.includes('video')) {
    return `Do you offer ${category} shoots like "${shortTitle}" and what is included?`
  }
  if (lower.includes('fashion') || lower.includes('model') || lower.includes('beauty')) {
    return `Are you available for ${category} bookings styled like "${shortTitle}"?`
  }
  if (lower.includes('art') || lower.includes('design') || lower.includes('craft')) {
    return `Do you accept custom ${category} commissions in the style of "${shortTitle}"?`
  }
  if (lower.includes('dance') || lower.includes('act') || lower.includes('comedy') || lower.includes('perform')) {
    return `Can I book you for a live ${category} appearance like "${shortTitle}"?`
  }
  if (lower.includes('content') || lower.includes('writ')) {
    return `Do you take brand or ${category} commissions like "${shortTitle}"?`
  }
  return `Are you accepting ${category} bookings related to "${shortTitle}"?`
}

export function buildLiveSessionContext({ stream, hostHats = [], competition = null } = {}) {
  const cleanTitle = cleanLine(stream?.title || 'Live session', 80)
  const shortTitle = cleanLine(stream?.title || 'this session', 44)
  const cleanCategory = cleanLine(stream?.category || 'Talent', 50)
  const status = String(stream?.status || 'live').toLowerCase()
  const matchingHat = pickMatchingHat(stream, hostHats)
  const hatTitle = matchingHat ? cleanLine(matchingHat.hat_title, 44) : ''
  const hatRate = formatHatRate(matchingHat)
  const compTitle = competition ? cleanLine(competition.title, 40) : ''

  const session_context = {
    stream_id: stream?.id || null,
    title: cleanTitle,
    category: cleanCategory,
    status,
    matching_hat_id: matchingHat?.id || null,
    matching_hat_title: matchingHat?.hat_title || null,
    competition_id: competition?.id || null,
    competition_title: competition?.title || null,
  }

  const questions = []

  questions.push({
    id: 'session_booking_fit',
    label: `Book for ${cleanCategory}`,
    message: categoryOfferQuestion(cleanCategory, shortTitle),
  })

  if (matchingHat) {
    if (matchingHat.price_type === 'fixed' && hatRate) {
      questions.push({
        id: 'hat_pricing_check',
        label: `${hatTitle} (${hatRate})`,
        message: `Is "${hatTitle}" open to book at ${hatRate} for a scope like "${shortTitle}"?`,
      })
    } else if (matchingHat.price_type === 'range' && hatRate) {
      questions.push({
        id: 'hat_range_quote',
        label: `Quote for ${hatTitle}`,
        message: `What budget fits a scope like "${shortTitle}" under "${hatTitle}" (${hatRate})?`,
      })
    } else {
      questions.push({
        id: 'hat_scope_check',
        label: `Ask about ${hatTitle}`,
        message: `What deliverables and timeline do you include in "${hatTitle}" for "${shortTitle}"?`,
      })
    }
  } else {
    questions.push({
      id: 'session_rate_check',
      label: `${cleanCategory} rates`,
      message: `What is your starting rate and turnaround for ${cleanCategory} bookings from "${shortTitle}"?`,
    })
  }

  if (competition && compTitle) {
    questions.push({
      id: 'competition_followup',
      label: `After ${compTitle}`,
      message: `Can I book you for ${cleanCategory} work once "${compTitle}" wraps?`,
    })
  } else if (status === 'starting') {
    questions.push({
      id: 'starting_availability',
      label: 'Next booking slot',
      message: `Before "${shortTitle}" starts, when is your next open ${cleanCategory} booking slot?`,
    })
  } else if (matchingHat?.delivery_mode) {
    const mode = String(matchingHat.delivery_mode).toLowerCase()
    questions.push({
      id: 'delivery_mode_check',
      label: `${matchingHat.delivery_mode} availability`,
      message: `For "${hatTitle}", are you open to ${mode} ${cleanCategory} bookings from "${shortTitle}"?`,
    })
  } else {
    questions.push({
      id: 'session_availability',
      label: 'Earliest availability',
      message: `When is your earliest availability for a ${cleanCategory} booking discussed in "${shortTitle}"?`,
    })
  }

  return {
    session_context,
    quick_questions: questions.map((item) => ({
      id: item.id,
      label: item.label,
      message: item.message.slice(0, 240),
    })),
  }
}
