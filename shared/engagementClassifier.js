import { ENGAGEMENT_TYPES } from './engagementTypes.js'

/**
 * Context-aware semantic classifier mapping Hits & Vibes post text to one of
 * the 11 established ChombuTar engagement types from shared/engagementTypes.js.
 *
 * - Preserves the subscriber's original text unchanged.
 * - Never converts a Hits & Vibes post into a Showroom or Bentofield post.
 * - Uses weighted phrase, intent, and contextual co-occurrence signals rather
 *   than naive single-keyword matching.
 * - Multi-label / ambiguous handling remains configurable (see Section 23).
 */
const INTENT_PROFILES = Object.freeze([
  {
    type: 'Paid Booking',
    phrases: [
      { re: /\b(available for|taking|accepting|open for)\s+(bookings?|gigs?|commissions?|orders?|shoots?|clients?)\b/i, weight: 4.2 },
      { re: /\b(book me|hire me for a (gig|shoot|event|session)|rate card|day rate|hourly rate|per event|starting at|deposit required|escrow)\b/i, weight: 4.0 },
      { re: /\b(need a|looking for a)\s+[\w\s]{0,24}(photographer|videographer|dj|mc|stylist|makeup|designer|baker|caterer|artist|editor|developer|driver|cleaner)\b/i, weight: 3.1 },
      { re: /\b(budget|fee|invoice|paid gig|paid shoot|quote|price list|commission open)\b/i, weight: 2.5 },
    ],
    context: [/\b(ngn|naira|₦|usd|\$|£|payment|deliver|deadline|wedding|event|shoot|session|client)\b/i],
  },
  {
    type: 'Collaboration',
    phrases: [
      { re: /\b(looking (to|for someone to)\s+collab(orate)?|let'?s\s+collab(orate)?|open to collabs?|collab\s+opportunity|creative partner)\b/i, weight: 4.5 },
      { re: /\b(feature on|co-?create|co-?produce|team up|link up|joint project|split credits?|mutual benefit|profit share|revenue share)\b/i, weight: 3.8 },
      { re: /\b(who wants to\s+(work|shoot|record|build|create)\s+together|need a\s+[\w\s]{0,20}\s+to\s+collab)\b/i, weight: 4.0 },
    ],
    context: [/\b(together|partner|crew|collective|band|duo|feature|ft\.?|remix|shoot|project|credit)\b/i],
  },
  {
    type: 'Sponsorship',
    phrases: [
      { re: /\b(seeking|looking for|open to|calling for)\s+(?:[\w-]+\s+){0,2}sponsors?(ship)?\b/i, weight: 4.9 },
      { re: /\b(brand\s+(deal|ambassador|partner(ship)?|endorsement|sponsorship)|sponsor\s+(my|our|this)|product placement|media kit)\b/i, weight: 4.4 },
      { re: /\b(want to sponsor|willing to sponsor|backing\s+(an?\s+)?(event|show|creator|talent))\b/i, weight: 4.1 },
    ],
    context: [/\b(brand|visibility|reach|audience|campaign|logo|promo|event|festival|tour|episode|deck|media kit|sponsorship)\b/i],
  },
  {
    type: 'Hire',
    phrases: [
      { re: /\b(we('?re| are)\s+hiring|now\s+hiring|job\s+(opening|vacancy|posting|role)|full-?time|part-?time|monthly salary|contract role)\b/i, weight: 4.6 },
      { re: /\b(send (your )?(cv|resume|portfolio)|apply\s+(now|here|for this role)|recruiting|seeking an?\s+(assistant|manager|developer|designer|editor|intern|staff))\b/i, weight: 3.9 },
      { re: /\b(open to\s+(full-?time|employment|new roles)|looking for\s+(a job|employment|work full-?time))\b/i, weight: 3.8 },
    ],
    context: [/\b(salary|payroll|remote|onsite|hybrid|experience|years|responsibilities|team|office|role|position|cv)\b/i],
  },
  {
    type: 'Volunteer / Exposure',
    phrases: [
      { re: /\b(volunteer(ing)?|unpaid|pro\s*bono|for\s+exposure|for\s+credit|portfolio\s+(building|piece|shoot)|tfp|trade for (print|photos|credit))\b/i, weight: 4.5 },
      { re: /\b(charity|community\s+(project|service|drive)|non-?profit|ngo|free\s+(shoot|help|support)\s+for)\b/i, weight: 3.6 },
      { re: /\b(looking for\s+(models?|crew|helpers?)\s+(for|to)\s+(practice|test shoot|portfolio))\b/i, weight: 4.1 },
    ],
    context: [/\b(experience|credit|cause|community|practice|test|free|give back|support)\b/i],
  },
  {
    type: 'Post a Challenge',
    phrases: [
      { re: /\b((drop|join|try|accept|launch(ing)?)\s+(the|this|my|a)\s+challenge|challenge\s+(is live|open|time|entry|entries)|contest|competition|giveaway|battle)\b/i, weight: 4.5 },
      { re: /\b(best\s+(entry|submission|video|design|verse|beat|cover)\s+wins|prize\s+pool|winner\s+gets|judge(s|d)|voting|deadline to enter)\b/i, weight: 4.3 },
      { re: /\b(#?\w*challenge|open verse|remix contest|design brief|pitch competition)\b/i, weight: 3.8 },
    ],
    context: [/\b(win|prize|reward|submit|entry|rules|tag|duet|round|finalist|judge)\b/i],
  },
  {
    type: 'Mentorship / Coaching',
    phrases: [
      { re: /\b(mentor(ship|ing)?|1-?on-?1\s+(coach(ing)?|session|call|guidance)|career\s+(advice|guidance|coach)|office hours|accountability partner)\b/i, weight: 4.6 },
      { re: /\b(looking for a mentor|need a mentor|seeking guidance|taking\s+mentees|offering\s+mentorship|review(ing)?\s+portfolios?)\b/i, weight: 4.4 },
      { re: /\b(tips for beginners|how do i break into|feedback on my\s+(work|craft|career|mix|reel))\b/i, weight: 3.4 },
    ],
    context: [/\b(learn|grow|beginner|junior|advice|guide|lesson|feedback|career|journey|coach|ask)\b/i],
  },
  {
    type: 'Audition / Tryout',
    phrases: [
      { re: /\b(audition(s|ing)?|casting\s+call|open\s+call|tryout(s)?|screen\s+test|talent\s+search|role\s+call|extras?\s+needed)\b/i, weight: 4.7 },
      { re: /\b(looking for\s+(actors?|actresses?|models?|dancers?|singers?|vocalists?|hosts?|presenters?)\s+(for|to cast))\b/i, weight: 4.0 },
      { re: /\b(self-?tape|monologue|call\s*back|callback|casting director|submit your\s+(reel|headshot|audition))\b/i, weight: 4.2 },
    ],
    context: [/\b(film|movie|series|skit|commercial|stage|runway|shoot|role|character|script|headshot|reel|callback)\b/i],
  },
  {
    type: 'Workshop / Masterclass',
    phrases: [
      { re: /\b(workshop|masterclass|bootcamp|training\s+(session|program|cohort)|seminar|webinar|live\s+class|crash\s+course|hands-?on\s+class)\b/i, weight: 4.7 },
      { re: /\b(register\s+(now|here|today)|enroll|limited\s+seats|tickets?\s+(available|live)|cohort\s+\d+|sign up to learn)\b/i, weight: 3.7 },
      { re: /\b(i('?m| am)\s+teaching|learn\s+how\s+to\s+[\w\s]{3,32}(in|with|from))\b/i, weight: 3.5 },
    ],
    context: [/\b(learn|teach|curriculum|syllabus|certificate|students?|class|course|session|register|seat|replay|live)\b/i],
  },
  {
    type: 'Exhibition / Showcase',
    phrases: [
      { re: /\b(exhibition|gallery\s+(opening|show|night)|art\s+show|pop-?up|showcase|premiere|listening\s+party|screening|fashion\s+show|launch\s+event|recital)\b/i, weight: 4.4 },
      { re: /\b(just\s+(finished|wrapped|dropped|completed|released|launched)|check out my\s+(latest|new)|new\s+(work|piece|reel|project|look|mix|track)|behind the scenes|bts|sneak peek|work in progress|wip)\b/i, weight: 3.5 },
      { re: /\b(proud to share|excited to share|sharing my latest|latest\s+(shoot|design|painting|edit|build))\b/i, weight: 3.3 },
    ],
    context: [/\b(art|photo|video|music|design|fashion|show|gallery|drop|release|preview|clip|craft|stage|live|wrap|shoot)\b/i],
  },
  {
    type: 'Investment / Partnership',
    phrases: [
      { re: /\b(investor(s)?|invest(ment|ing)|seed\s+(round|funding)|pre-?seed|raising\s+(funds|capital|money)|angel\s+investor|equity|co-?founder)\b/i, weight: 4.8 },
      { re: /\b(business\s+partner(ship)?|strategic\s+partner(ship)?|joint\s+venture|pitch\s+deck|valuation|traction|revenue\s+model|capital\s+needed)\b/i, weight: 4.5 },
      { re: /\b(looking for\s+(funding|backers?|co-?founders?|investors?)|open to\s+(equity|strategic)\s+partnerships?)\b/i, weight: 4.3 },
    ],
    context: [/\b(startup|venture|scale|funding|capital|equity|roi|growth|founder|pitch|deal|market|launch|expand)\b/i],
  },
])

const NEGATION_RE = /\b(not|no|never|without|don'?t|doesn'?t|didn'?t|isn'?t|aren'?t|won'?t)\s+(\w+\s+){0,2}$/i

/**
 * Return the best engagement type plus confidence and top candidate scores.
 * Defaults to 'Exhibition / Showcase' when a general Vibe shares craft/updates
 * without explicit commercial, hiring, or event-specific intent.
 */
export function classifyVibeEngagement(rawText = '') {
  const text = String(rawText || '').trim()
  if (!text) {
    return {
      engagement_type: 'Exhibition / Showcase',
      confidence: 0.2,
      ambiguous: true,
      candidates: ['Exhibition / Showcase'],
      method: 'default',
    }
  }

  const scored = INTENT_PROFILES.map((profile) => {
    let score = 0
    for (const { re, weight } of profile.phrases) {
      const match = text.match(re)
      if (!match) continue
      const prefix = text.slice(Math.max(0, (match.index || 0) - 24), match.index || 0)
      if (NEGATION_RE.test(prefix)) {
        score += weight * 0.15
      } else {
        score += weight
      }
    }
    let contextHits = 0
    for (const re of profile.context) {
      if (re.test(text)) contextHits += 1
    }
    score += Math.min(contextHits, 3) * 0.45

    // Question/advice phrasing boosts Mentorship slightly when seeking help.
    if (profile.type === 'Mentorship / Coaching' && /\?\s*$/.test(text) && /\b(how|should|advice|tips|best way)\b/i.test(text)) {
      score += 1.2
    }
    return { type: profile.type, score }
  })

  scored.sort((a, b) => b.score - a.score)
  const best = scored[0]
  const runnerUp = scored[1]
  const validBest = ENGAGEMENT_TYPES.includes(best?.type) && best.score >= 1.1 ? best.type : 'Exhibition / Showcase'
  const totalPositive = scored.reduce((sum, item) => sum + Math.max(0, item.score), 0)
  const confidence = totalPositive > 0 ? Math.min(0.98, Math.max(0.25, best.score / Math.max(totalPositive, 4.5))) : 0.25
  const ambiguous = Boolean(best.score < 2.2 || (runnerUp && runnerUp.score >= best.score * 0.8))

  return {
    engagement_type: validBest,
    confidence: Number(confidence.toFixed(2)),
    ambiguous,
    candidates: scored.filter((item) => item.score >= 1.2).slice(0, 3).map((item) => item.type),
    method: 'semantic_context_v1',
  }
}

export function normalizeHomeEngagementFilter(value) {
  const clean = String(value || '').trim()
  if (!clean || clean.toLowerCase() === 'all') return ''
  return ENGAGEMENT_TYPES.find((item) => item.toLowerCase() === clean.toLowerCase()) || ''
}
