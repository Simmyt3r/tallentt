// Server-side Asoo AI orchestration layer consolidated on top of CGTOIM.
// - Rules-first, cost-efficient routing reusing existing EOMS, ODMS, Home, Calendar,
//   Corporate Accounts, and Data Intelligence Dashboards (never duplicates engines).
// - Selective @google/genai (Interactions API, store: false) ONLY when GEMINI_API_KEY
//   is configured AND the query benefits from natural-language synthesis.
// - Strictly enforces RBAC, privacy/visibility, commercial integrity safeguards,
//   conversation ownership isolation, audit trails, and odms_cost_events tracking.

import { GoogleGenAI } from '@google/genai'
import { query } from './db.js'
import { getSessionUser } from './auth.js'
import { json, methodNotAllowed, readBody } from './http.js'
import { isUserAdmin, listOpportunities } from './ecosystemEoms.js'
import { getDataIntelligenceDashboards } from './ecosystemGovernance.js'
import { getMatchTrafficAnalytics, getMyMatches } from './ecosystemOdms.js'
import { listGlobalCalendarEvents } from './ecosystemProgrammes.js'
import { getHomeSubscriberGallery } from './homeSubscriberGallery.js'
import { listUserBusinesses } from './businessAccounts.js'
import {
  ASOO_MODULE_CONTEXTS,
  ASOO_NAV_ROUTES,
  CGTOIM_AUDIT_MATRIX,
  checkCommercialSafeguard,
} from '../../shared/asooAi.js'

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const MAX_PROMPT_LEN = 1200
const DEFAULT_GEMINI_MODEL = 'gemini-helium'

let asooSchemaPromise = null
export async function ensureAsooSchema() {
  if (asooSchemaPromise) return asooSchemaPromise
  asooSchemaPromise = (async () => {
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS asoo_conversations (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL,
          title TEXT NOT NULL DEFAULT 'New conversation',
          module_context TEXT NOT NULL DEFAULT 'asoo',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_asoo_conv_user ON asoo_conversations (user_id, updated_at DESC)`)
      await query(`
        CREATE TABLE IF NOT EXISTS asoo_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          conversation_id UUID NOT NULL REFERENCES asoo_conversations(id) ON DELETE CASCADE,
          user_id UUID NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
          content TEXT NOT NULL,
          module_context TEXT NOT NULL DEFAULT 'asoo',
          intent TEXT,
          engine_mode TEXT,
          model_name TEXT,
          cards_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          links_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          safeguard_code TEXT,
          latency_ms INT NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_asoo_msg_conv ON asoo_messages (conversation_id, created_at ASC)`)
      await query(`
        CREATE TABLE IF NOT EXISTS asoo_audit_logs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID,
          conversation_id UUID,
          module_context TEXT,
          intent TEXT,
          engine_mode TEXT,
          safeguard_code TEXT,
          estimated_cost_kobo NUMERIC(12, 4) NOT NULL DEFAULT 0,
          latency_ms INT NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`
        CREATE TABLE IF NOT EXISTS odms_cost_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          category TEXT NOT NULL CHECK (category IN ('database', 'storage', 'ai_processing', 'notifications', 'matching_cycle', 'human_assisted')),
          units NUMERIC(12, 4) NOT NULL DEFAULT 1,
          estimated_cost_kobo NUMERIC(12, 2) NOT NULL DEFAULT 0,
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      return true
    } catch (err) {
      asooSchemaPromise = null
      console.error('ensureAsooSchema error:', err.message)
      return false
    }
  })()
  return asooSchemaPromise
}

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) return null
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  })
}

async function logAsooUsage({ userId, conversationId, moduleContext, intent, engineMode, safeguardCode = null, latencyMs = 0 }) {
  const isGemini = engineMode === 'cgtoim_gemini'
  const asooKind = isGemini ? 'asoo_gemini_inference' : 'asoo_rules_query'
  const estCostKobo = isGemini ? 1.5 : 0
  await query(
    `INSERT INTO asoo_audit_logs (user_id, conversation_id, module_context, intent, engine_mode, safeguard_code, estimated_cost_kobo, latency_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [userId, conversationId || null, moduleContext, intent, engineMode, safeguardCode, estCostKobo, Math.max(0, Math.round(latencyMs))],
  ).catch(() => {})
  await query(
    `INSERT INTO odms_cost_events (category, units, estimated_cost_kobo, metadata)
     VALUES ('ai_processing', 1, $1, $2::jsonb)`,
    [
      estCostKobo,
      JSON.stringify({
        user_id: userId,
        asoo_kind: asooKind,
        module_context: moduleContext,
        intent,
        engine_mode: engineMode,
        safeguard_code: safeguardCode,
      }),
    ],
  ).catch((err) => {
    console.error('logAsooUsage odms_cost_events error:', err.message)
  })
}

function matchNavigationIntent(text) {
  const q = String(text || '').toLowerCase()
  const isNavVerb = /\b(go to|open|take me|navigate|visit|show me|jump to|where is|find my)\b/.test(q)
  if (!isNavVerb && q.split(/\s+/).length > 4) return null
  const matches = []
  for (const route of ASOO_NAV_ROUTES) {
    if (route.keywords.some((kw) => q.includes(kw))) {
      matches.push(route)
    }
  }
  return matches.length > 0 ? matches.slice(0, 3) : null
}

function extractSearchQuery(text) {
  return String(text || '')
    .replace(/\b(find|search|look for|show|list|recommend|discover|me|for|on|in|chombutar|talented|talent|talents|subscribers?|creatives?|open|available|opportunities?|please|can you|i want|i need)\b/gi, ' ')
    .replace(/[^\w\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

function summarizeContextHelp(moduleContext) {
  const ctx = ASOO_MODULE_CONTEXTS[moduleContext] || ASOO_MODULE_CONTEXTS.asoo
  const links = []
  const routeMatch = ASOO_NAV_ROUTES.find((r) => r.id === ctx.id)
  if (routeMatch) links.push({ label: `Open ${routeMatch.label}`, path: routeMatch.path })
  return {
    reply: `You are currently in **${ctx.label}** — ${ctx.summary}\n\nTry asking Asoo AI to search talents or opportunities, explain EOMS or escrow rules, summarize your intelligence dashboard, or navigate directly to another Chombutar module.`,
    links,
    cards: [],
    intent: 'context_help',
  }
}

async function runRulesFirstAssistant(userId, message, moduleContext, isAdmin) {
  const q = String(message || '').toLowerCase()

  // 1. Mandatory Commercial, Privacy & Financial Safeguards (ALWAYS checked first)
  const safeguard = checkCommercialSafeguard(message)
  if (safeguard) {
    return {
      intent: 'safeguard_refusal',
      engine_mode: 'cgtoim_safeguard',
      safeguard_code: safeguard.code,
      reply: safeguard.message,
      links: safeguard.links || [],
      cards: [],
      handled: true,
    }
  }

  // 2. Direct Module Explanations (zero LLM cost)
  if (/\b(lifecycle|10 statuses|opportunity status|draft.*archived)\b/.test(q)) {
    return {
      intent: 'eoms_guidance',
      engine_mode: 'cgtoim_rules',
      reply:
        'EOMS uses 10 unified lifecycle statuses across all 11 engagement types: Draft, Published, Applications Closed, Under Review, Selection/Negotiation, Active, Completed, Cancelled, Suspended, and Archived.\n\nVisibility (Public, Restricted, Invitation-only) stays strictly separate from Eligibility (who qualifies to participate).',
      links: [
        { label: 'Open EOMS Opportunities', path: '/opportunities' },
        { label: 'Open My Desk', path: '/desk' },
      ],
      cards: [],
      handled: true,
    }
  }

  if (/\b(visibility|eligibility|invitation-only|restricted)\b/.test(q) && /\b(eoms|opportunit|difference|compare|calendar|access)\b/.test(q)) {
    return {
      intent: 'visibility_guidance',
      engine_mode: 'cgtoim_rules',
      reply:
        '• **EOMS Visibility**: Public (discoverable by all), Restricted (eligible or invited users), or Invitation-only.\n• **EOMS Eligibility**: Determines who qualifies to participate — visibility never overrides eligibility.\n• **Global Calendar Access**: Public (all registered subscribers), Restricted (eligible/invited), or Private (owner & authorised parties only).',
      links: [
        { label: 'Open EOMS', path: '/opportunities' },
        { label: 'Open Global Calendar', path: '/calendar' },
      ],
      cards: [],
      handled: true,
    }
  }

  if (/\b(escrow|service fee|commission|how.*payment.*work|dispute|advertising rule|sponsored)\b/.test(q)) {
    return {
      intent: 'commercial_guidance',
      engine_mode: 'cgtoim_rules',
      reply:
        'All commercial transactions follow Chombutar’s official escrow and fee rules:\n• Funded gig deals record disclosed service charges and hold funds in milestone escrow until delivery confirmation.\n• Corporate advertising is strictly labelled **Sponsored**, priced and budgeted independently, and never buys organic ranking, Top 12, or Hall of Fame recognition.\n• Disputes and refunds are handled through the Dispute Centre.',
      links: [
        { label: 'Open Wallet', path: '/wallet' },
        { label: 'Open My Deals', path: '/deals' },
        { label: 'Open Advertise', path: '/advertise' },
      ],
      cards: [],
      handled: true,
    }
  }

  if (/\b(cascade|mini showroom|global view)\b/.test(q)) {
    return {
      intent: 'showroom_guidance',
      engine_mode: 'cgtoim_rules',
      reply:
        'Inside Showroom, open the three-dot menu beside the title to switch between **Global View** (all eligible showcases, filtered by All / Top 12 / Trending / New & Rising / Near You) and **Cascade View** (subscriber directory). Selecting **View** on a subscriber opens their Mini Showroom using the Global View layout scoped to that subscriber.',
      links: [{ label: 'Open Showroom', path: '/showroom' }],
      cards: [],
      handled: true,
    }
  }

  if (/\b(role|permission|officer|corporate account|business dashboard)\b/.test(q) && /\b(how|work|overview|list|show|my)\b/.test(q)) {
    const businesses = await listUserBusinesses(userId).catch(() => [])
    const cards = businesses.slice(0, 5).map((b) => ({
      type: 'corporate',
      title: b.business_name,
      subtitle: `${b.category || 'Corporate Account'} · Role: ${b.member_role}`,
      path: `/corporate/${b.id}`,
    }))
    return {
      intent: 'corporate_overview',
      engine_mode: 'cgtoim_rules',
      reply:
        businesses.length > 0
          ? `You have access to **${businesses.length}** isolated Corporate Account(s). Corporate profiles, officers, campaigns, billing, and audit logs remain strictly separated from your personal account and Home Card.`
          : 'You do not belong to any Corporate Account yet. You can create an independent Corporate Account from your profile menu or Corporate Dashboard without affecting your personal account or Home Card.',
      links: [
        { label: 'Open Corporate Dashboard', path: '/corporate' },
        { label: 'Add Corporate Account', path: '/corporate/new' },
      ],
      cards,
      handled: true,
    }
  }

  // 3. Subscriber / Admin Intelligence Summary (reuses existing CGTOIM dashboards)
  if (/\b(intelligence|analytics|summary|stats|dashboard|cost|usage|traffic)\b/.test(q)) {
    const [intel, traffic] = await Promise.all([
      getDataIntelligenceDashboards(userId, { scope: isAdmin ? 'platform' : 'personal' }).catch(() => null),
      getMatchTrafficAnalytics(userId, { scope: isAdmin ? 'platform' : 'personal' }).catch(() => null),
    ])
    const sub = intel?.dashboards?.subscriber_client || {}
    const totals = traffic?.totals || {}
    let reply =
      `Here is your authorised **CGTOIM Subscriber Intelligence** summary:\n` +
      `• Recommendations received: **${sub.recommendations_received || 0}** (${sub.opportunities_viewed || 0} viewed)\n` +
      `• Applications: **${sub.applications || 0}** · Saved: **${sub.opportunities_saved || 0}** · Completed: **${sub.completed_engagements || 0}**\n` +
      `• Opportunities created: **${sub.opportunities_created || 0}** (${sub.opportunities_published || 0} published)\n` +
      `• My Matches navigation: **${totals.clicks || 0}** clicks, **${totals.interface_visits || 0}** interface visits`

    if (isAdmin && intel?.dashboards?.platform_management) {
      const pm = intel.dashboards.platform_management
      const totalCost = (pm.costs || []).reduce((sum, c) => sum + Number(c.estimated_cost_kobo || 0), 0)
      reply +=
        `\n\n**Admin Platform Intelligence** (authorised):\n` +
        `• Opportunities total: **${pm.opportunities_health?.total || 0}** (${pm.opportunities_health?.sponsored || 0} sponsored)\n` +
        `• Open governance cases: **${pm.open_governance_cases || 0}**\n` +
        `• Recorded AI/ODMS cost units: **₦${(totalCost / 100).toFixed(2)}** (${totalCost.toFixed(2)} kobo)`
    }
    return {
      intent: 'intelligence_summary',
      engine_mode: 'cgtoim_rules',
      reply,
      links: [
        { label: 'Open My Matches', path: '/matches' },
        { label: 'Open My Rankings', path: '/rankings' },
        ...(isAdmin ? [{ label: 'Open Admin Dashboard', path: '/admin' }] : []),
      ],
      cards: [],
      handled: true,
    }
  }

  // 4. Calendar Lookup (reuses existing listGlobalCalendarEvents with access enforcement)
  if (/\b(calendar|upcoming event|schedule|audition date|workshop date|deadline)\b/.test(q)) {
    const cal = await listGlobalCalendarEvents({}, userId).catch(() => ({ events: [] }))
    const events = (cal?.events || []).slice(0, 5)
    const cards = events.map((e) => ({
      type: 'event',
      title: e.title,
      subtitle: `${e.event_type || 'event'} · ${e.access_classification || 'public'}${e.starts_at ? ` · ${new Date(e.starts_at).toLocaleDateString()}` : ''}`,
      path: '/calendar',
    }))
    return {
      intent: 'calendar_lookup',
      engine_mode: 'cgtoim_rules',
      reply:
        events.length > 0
          ? `Found **${events.length}** authorised Global Calendar event(s):`
          : 'There are no authorised calendar events scheduled right now. You can add personal entries or sync EOMS activities inside Global Calendar.',
      links: [{ label: 'Open Global Calendar', path: '/calendar' }],
      cards,
      handled: true,
    }
  }

  // 5. My Matches Lookup (reuses existing ODMS)
  if (/\b(match|matches|recommend|eligible|for me)\b/.test(q)) {
    const matchesData = await getMyMatches(userId, {}).catch(() => null)
    const sections = matchesData?.sections || {}
    const combined = [
      ...(sections.best_matches || []),
      ...(sections.recommended_opportunities || []),
      ...(sections.open_opportunities || []),
    ].slice(0, 5)
    const cards = combined.map((m) => ({
      type: 'opportunity',
      title: m.title || m.opportunity_title || 'Opportunity',
      subtitle: `${String(m.engagement_type || '').replace(/_/g, ' ')} · ${m.host_label || 'Explore'}`,
      path: m.host_path || '/opportunities',
    }))
    return {
      intent: 'matches_lookup',
      engine_mode: 'cgtoim_rules',
      reply:
        cards.length > 0
          ? `Here are **${cards.length}** authorised matches from ODMS & EOMS. Each links back to its host interface (Showroom, Bentofield, or Hits & Vibes) for deeper exploration:`
          : 'No active ODMS matches are ready yet. Update your Talent niches and matching preferences in My Matches to unlock tailored recommendations.',
      links: [
        { label: 'Open My Matches', path: '/matches' },
        { label: 'Open EOMS Opportunities', path: '/opportunities' },
      ],
      cards,
      handled: true,
    }
  }

  // 6. Opportunity Search (reuses existing EOMS listOpportunities)
  if (/\b(opportunit|booking|hire|sponsorship|challenge|mentor|workshop|audition|exhibition|investment|volunteer|collaboration)\b/.test(q)) {
    const term = extractSearchQuery(message)
    const engMap = [
      ['paid booking', 'paid_booking'],
      ['booking', 'paid_booking'],
      ['collaboration', 'collaboration'],
      ['hire', 'hire'],
      ['sponsorship', 'sponsorship'],
      ['volunteer', 'volunteer_exposure'],
      ['challenge', 'post_challenge'],
      ['mentor', 'mentor_coaching'],
      ['coaching', 'mentor_coaching'],
      ['audition', 'audition_tryout'],
      ['workshop', 'workshop_masterclass'],
      ['masterclass', 'workshop_masterclass'],
      ['exhibition', 'exhibition_showcase'],
      ['investment', 'investment_partnership'],
      ['partnership', 'investment_partnership'],
    ]
    const matchedEng = engMap.find(([kw]) => q.includes(kw))?.[1] || ''
    const res = await listOpportunities(userId, {
      ...(matchedEng ? { engagement_type: matchedEng } : {}),
      ...(term && term.length >= 2 && !matchedEng ? { search: term } : {}),
      status: 'published',
    }).catch(() => ({ opportunities: [] }))
    const opps = (res?.opportunities || []).slice(0, 5)
    const cards = opps.map((o) => ({
      type: 'opportunity',
      title: o.title,
      subtitle: `${String(o.engagement_type || '').replace(/_/g, ' ')} · ${o.visibility || 'public'}${o.location_label ? ` · ${o.location_label}` : ''}`,
      path: '/opportunities',
    }))
    return {
      intent: 'opportunity_search',
      engine_mode: 'cgtoim_rules',
      reply:
        opps.length > 0
          ? `Found **${opps.length}** published EOMS opportunity record(s)${matchedEng ? ` for **${matchedEng.replace(/_/g, ' ')}**` : ''}:`
          : `No published EOMS opportunities matched that filter yet. You can browse all opportunities or publish one inside My Desk → Opportunities.`,
      links: [
        { label: 'Open EOMS Opportunities', path: '/opportunities' },
        { label: 'Open My Matches', path: '/matches' },
      ],
      cards,
      handled: true,
    }
  }

  // 7. Talent / Subscriber Discovery (reuses Home Subscriber Gallery — strictly excludes business_only)
  if (/\b(find|search|talent|talents|subscriber|photographer|designer|chef|singer|dancer|actor|stylist|developer|model|cinematographer|artist|creator)\b/.test(q)) {
    const term = extractSearchQuery(message)
    const res = await getHomeSubscriberGallery({
      userId,
      identity: 'talent',
      search: term,
      limit: 6,
    }).catch(() => ({ homeCards: [] }))
    const found = (res?.homeCards || []).slice(0, 5)
    const cards = found.map((c) => ({
      type: 'talent',
      title: c.display_name,
      subtitle: `^${c.username}${c.trending_niche?.display_title ? ` · ${c.trending_niche.display_title}` : ''}${c.lga || c.country ? ` · ${[c.lga, c.country].filter(Boolean).join(', ')}` : ''}`,
      path: c.profile_path || `/profile/${encodeURIComponent(c.username)}`,
    }))
    return {
      intent: 'talent_search',
      engine_mode: 'cgtoim_rules',
      reply:
        found.length > 0
          ? `Found **${found.length}** individual Talent profile(s)${term ? ` matching "${term}"` : ''}. Corporate Accounts are excluded from individual Home Cards.`
          : `No individual Talent profiles matched "${term || 'your query'}" yet. Browse Home or Showroom to discover more creators.`,
      links: [
        { label: 'Open Home Gallery', path: '/home' },
        { label: 'Open Showroom', path: '/showroom' },
      ],
      cards,
      handled: true,
    }
  }

  // 8. Natural-Language Platform Navigation
  const navMatches = matchNavigationIntent(message)
  if (navMatches) {
    return {
      intent: 'navigation',
      engine_mode: 'cgtoim_rules',
      reply: `Direct navigation to **${navMatches.map((m) => m.label).join(', ')}**:`,
      links: navMatches.map((m) => ({ label: `Open ${m.label}`, path: m.path })),
      cards: [],
      handled: true,
    }
  }

  // Not fully handled by direct rules -> eligible for selective Gemini synthesis
  return { handled: false, intent: 'general_query' }
}

async function runSelectiveGemini({ userId, message, moduleContext, history, isAdmin }) {
  const ai = getGeminiClient()
  if (!ai) return null

  const ctx = ASOO_MODULE_CONTEXTS[moduleContext] || ASOO_MODULE_CONTEXTS.asoo
  const intel = await getDataIntelligenceDashboards(userId, { scope: isAdmin ? 'platform' : 'personal' }).catch(() => null)
  const sub = intel?.dashboards?.subscriber_client || {}

  const systemInstruction = [
    'You are Asoo AI, the unified, user-facing conversational assistant for Chombutar (by Mathsnavex Technologies Ltd).',
    'You sit on top of CGTOIM (Chombutar Global Talent and Opportunity Intelligence Model). Never pretend to replace CGTOIM or other modules.',
    `Active module context: ${ctx.label} — ${ctx.summary}`,
    `Authorised user summary (non-sensitive): recs=${sub.recommendations_received || 0}, applications=${sub.applications || 0}, completed=${sub.completed_engagements || 0}, created_opps=${sub.opportunities_created || 0}.`,
    'Mandatory rules: Keep answers concise (2–4 short sentences or bullets). NEVER waive fees, alter commissions, bypass escrow/payments, disclose private user contact data/NIN/hidden view counts, or claim to execute financial or administrative actions autonomously. Always direct commercial/paid steps to official Chombutar workflows (/deals, /wallet, /opportunities, /corporate).',
  ].join('\n')

  const priorSteps = []
  for (const h of (history || []).slice(-6)) {
    priorSteps.push({
      type: h.role === 'assistant' ? 'model_output' : 'user_input',
      content: [{ type: 'text', text: String(h.content || '').slice(0, 500) }],
    })
  }
  priorSteps.push({ type: 'user_input', content: [{ type: 'text', text: message }] })

  const interaction = await ai.interactions.create({
    model: DEFAULT_GEMINI_MODEL,
    input: priorSteps.length > 1 ? priorSteps : message,
    system_instruction: systemInstruction,
    generation_config: { thinking_level: 'low' },
    store: false,
  })

  const output = interaction?.output_text?.trim()
  if (!output) {
    throw Object.assign(new Error('Asoo AI received an empty response from the language model.'), { status: 502 })
  }
  return {
    reply: output,
    model_name: DEFAULT_GEMINI_MODEL,
    engine_mode: 'cgtoim_gemini',
  }
}

export async function getAsooOverview(userId) {
  await ensureAsooSchema()
  const admin = await isUserAdmin({ query }, userId)
  const [convsRes, costRes] = await Promise.all([
    query(
      `SELECT id, title, module_context, updated_at
       FROM asoo_conversations
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 20`,
      [userId],
    ),
    admin
      ? query(
          `SELECT COALESCE(metadata->>'asoo_kind', category) AS category,
                  COUNT(*)::int AS calls,
                  COALESCE(SUM(units), 0)::float AS total_units,
                  COALESCE(SUM(estimated_cost_kobo), 0)::float AS estimated_cost_kobo
           FROM odms_cost_events
           GROUP BY COALESCE(metadata->>'asoo_kind', category)
           ORDER BY category`,
        )
      : query(
          `SELECT metadata->>'asoo_kind' AS category,
                  COUNT(*)::int AS calls,
                  COALESCE(SUM(units), 0)::float AS total_units
           FROM odms_cost_events
           WHERE metadata->>'user_id' = $1 AND metadata ? 'asoo_kind'
           GROUP BY metadata->>'asoo_kind'
           ORDER BY category`,
          [userId],
        ),
  ])

  return {
    ai_identity: {
      name: 'Asoo AI',
      framework: 'CGTOIM (Chombutar Global Talent and Opportunity Intelligence Model)',
      provider_configured: Boolean(process.env.GEMINI_API_KEY),
      model_tier: process.env.GEMINI_API_KEY ? DEFAULT_GEMINI_MODEL : 'cgtoim_rules_only',
    },
    is_admin: admin,
    conversations: convsRes.rows || [],
    usage_summary: costRes.rows || [],
    audit_matrix: CGTOIM_AUDIT_MATRIX,
    module_contexts: ASOO_MODULE_CONTEXTS,
  }
}

export async function getAsooConversation(userId, conversationId) {
  await ensureAsooSchema()
  if (!UUID_RE.test(String(conversationId || ''))) {
    throw Object.assign(new Error('Invalid conversation ID.'), { status: 400 })
  }
  const { rows: convRows } = await query(
    `SELECT * FROM asoo_conversations WHERE id = $1 AND user_id = $2 LIMIT 1`,
    [conversationId, userId],
  )
  if (!convRows.length) {
    throw Object.assign(new Error('Conversation not found.'), { status: 404 })
  }
  const { rows: msgs } = await query(
    `SELECT id, role, content, module_context, intent, engine_mode, model_name, cards_json, links_json, safeguard_code, latency_ms, created_at
     FROM asoo_messages
     WHERE conversation_id = $1 AND user_id = $2
     ORDER BY created_at ASC
     LIMIT 100`,
    [conversationId, userId],
  )
  return { conversation: convRows[0], messages: msgs }
}

export async function handleAsooChat(userId, body = {}) {
  await ensureAsooSchema()
  const started = Date.now()
  const rawMessage = String(body?.message || '').trim()
  if (!rawMessage) {
    throw Object.assign(new Error('Enter a message for Asoo AI.'), { status: 400 })
  }
  const message = rawMessage.slice(0, MAX_PROMPT_LEN)
  const moduleContext = ASOO_MODULE_CONTEXTS[body?.module_context] ? body.module_context : 'asoo'
  const admin = await isUserAdmin({ query }, userId)

  let conversationId = body?.conversation_id && UUID_RE.test(String(body.conversation_id))
    ? String(body.conversation_id)
    : null

  if (conversationId) {
    const { rows } = await query(
      `SELECT id FROM asoo_conversations WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [conversationId, userId],
    )
    if (!rows.length) {
      throw Object.assign(new Error('Conversation not found.'), { status: 404 })
    }
  } else {
    const title = message.slice(0, 64)
    const { rows } = await query(
      `INSERT INTO asoo_conversations (user_id, title, module_context)
       VALUES ($1,$2,$3) RETURNING id`,
      [userId, title, moduleContext],
    )
    conversationId = rows[0].id
  }

  // Persist user turn
  await query(
    `INSERT INTO asoo_messages (conversation_id, user_id, role, content, module_context)
     VALUES ($1,$2,'user',$3,$4)`,
    [conversationId, userId, message, moduleContext],
  )

  // Stage 1: Rules-first, cost-efficient CGTOIM resolution
  let result = await runRulesFirstAssistant(userId, message, moduleContext, admin)

  // Stage 2: Selective Gemini invocation ONLY if rules did not handle AND key is set
  let modelName = null
  if (!result.handled) {
    const { rows: historyRows } = await query(
      `SELECT role, content FROM asoo_messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 8`,
      [conversationId, userId],
    )
    const history = historyRows.reverse()
    if (process.env.GEMINI_API_KEY) {
      const geminiRes = await runSelectiveGemini({
        userId,
        message,
        moduleContext,
        history,
        isAdmin: admin,
      })
      modelName = geminiRes.model_name
      result = {
        intent: 'general_query',
        engine_mode: geminiRes.engine_mode,
        reply: geminiRes.reply,
        links: [{ label: 'Open Explore', path: '/explore' }, { label: 'Open My Matches', path: '/matches' }],
        cards: [],
        safeguard_code: null,
      }
    } else {
      const help = summarizeContextHelp(moduleContext)
      result = {
        intent: help.intent,
        engine_mode: 'cgtoim_rules',
        reply: `${help.reply}\n\n*(Running in CGTOIM rules-first mode — connect a Gemini API key in Settings > Secrets to enable open-ended conversational reasoning.)*`,
        links: help.links,
        cards: help.cards,
        safeguard_code: null,
      }
    }
  }

  const latencyMs = Date.now() - started

  // Persist assistant turn
  const { rows: saved } = await query(
    `INSERT INTO asoo_messages
       (conversation_id, user_id, role, content, module_context, intent, engine_mode, model_name, cards_json, links_json, safeguard_code, latency_ms)
     VALUES ($1,$2,'assistant',$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11)
     RETURNING id, role, content, module_context, intent, engine_mode, model_name, cards_json, links_json, safeguard_code, latency_ms, created_at`,
    [
      conversationId,
      userId,
      result.reply,
      moduleContext,
      result.intent || 'general_query',
      result.engine_mode || 'cgtoim_rules',
      modelName,
      JSON.stringify(result.cards || []),
      JSON.stringify(result.links || []),
      result.safeguard_code || null,
      latencyMs,
    ],
  )
  await query(`UPDATE asoo_conversations SET updated_at = NOW() WHERE id = $1`, [conversationId]).catch(() => {})

  await logAsooUsage({
    userId,
    conversationId,
    moduleContext,
    intent: result.intent || 'general_query',
    engineMode: result.engine_mode || 'cgtoim_rules',
    safeguardCode: result.safeguard_code || null,
    latencyMs,
  })

  return {
    conversation_id: conversationId,
    message: saved[0],
  }
}

export async function handleAsooRequest(req, res, parsedBody = null) {
  const session = getSessionUser(req)
  const userId = session?.sub || null
  if (!userId) return json(res, 401, { error: 'Sign in required to use Asoo AI.' })

  if (req.method === 'GET') {
    try {
      const action = String(req.query?.action || 'overview').trim()
      if (action === 'overview') return json(res, 200, await getAsooOverview(userId))
      if (action === 'conversation') return json(res, 200, await getAsooConversation(userId, req.query?.id))
      if (action === 'audit_matrix') return json(res, 200, { audit_matrix: CGTOIM_AUDIT_MATRIX })
      if (action === 'usage') {
        const overview = await getAsooOverview(userId)
        return json(res, 200, { is_admin: overview.is_admin, usage_summary: overview.usage_summary })
      }
      return json(res, 400, { error: 'Unknown Asoo AI GET action.' })
    } catch (err) {
      return json(res, err.status || 500, { error: err.message || 'Asoo AI error.' })
    }
  }

  if (req.method === 'POST') {
    try {
      const body = parsedBody || (await readBody(req))
      const action = String(body?.action || 'chat').trim()
      if (action === 'chat') return json(res, 200, await handleAsooChat(userId, body))
      if (action === 'delete_conversation') {
        await ensureAsooSchema()
        const id = String(body?.conversation_id || '')
        if (!UUID_RE.test(id)) return json(res, 400, { error: 'Invalid conversation ID.' })
        await query(`DELETE FROM asoo_conversations WHERE id = $1 AND user_id = $2`, [id, userId])
        return json(res, 200, { deleted: true })
      }
      return json(res, 400, { error: 'Unknown Asoo AI POST action.' })
    } catch (err) {
      return json(res, err.status || 500, { error: err.message || 'Asoo AI error.' })
    }
  }

  return methodNotAllowed(res, ['GET', 'POST'])
}
