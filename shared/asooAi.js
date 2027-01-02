// Shared Asoo AI module context definitions, navigation intents, commercial safeguards,
// and evidence-based CGTOIM consolidation audit matrix.

export const ASOO_MODULE_CONTEXTS = Object.freeze({
  home: {
    id: 'home',
    label: 'Home',
    summary: 'Individual subscriber discovery gallery across Talents, Clients, and Guests.',
    prompts: [
      'Find talented photographers in Lagos',
      'Show open paid bookings I can explore',
      'Explain my Home Card ranking signals',
    ],
  },
  explore: {
    id: 'explore',
    label: 'Explore',
    summary: 'Central hub connecting Showroom, Bentofield, Hits & Vibes, My Matches, and Hall of Fame.',
    prompts: [
      'Which Explore destination fits my goal?',
      'Show my current top matches',
      'Take me to Hall of Fame',
    ],
  },
  showroom: {
    id: 'showroom',
    label: 'Showroom',
    summary: 'Talent showcase and visual discovery environment (Global View, Cascade View, Mini Showroom).',
    prompts: [
      'Recommend talent niches trending on Chombutar',
      'Find audition or exhibition opportunities',
      'How do Cascade View and Mini Showroom work?',
    ],
  },
  bentofield: {
    id: 'bentofield',
    label: 'Bentofield',
    summary: 'Paid booking, talent marketing, commercial engagement, and escrow workflow environment.',
    prompts: [
      'Show open paid booking and hire opportunities',
      'How does milestone escrow protect my deal?',
      'Navigate to My Deals',
    ],
  },
  vibes: {
    id: 'vibes',
    label: 'Hits & Vibes',
    summary: 'Social posts, community interaction, mentorship, workshops, and challenges.',
    prompts: [
      'Find mentorship or workshop opportunities',
      'Show active challenges to join',
      'Take me to Global Calendar',
    ],
  },
  desk: {
    id: 'desk',
    label: 'My Desk',
    summary: 'Subscriber workspace housing EOMS (Opportunities) and the Global Calendar.',
    prompts: [
      'Summarize my EOMS activity and matches',
      'Show upcoming events on Global Calendar',
      'Help me draft a new engagement opportunity',
    ],
  },
  opportunities: {
    id: 'opportunities',
    label: 'EOMS Opportunities',
    summary: 'Unified management for all 11 Chombutar engagement types and lifecycle controls.',
    prompts: [
      'Explain the 10 EOMS lifecycle statuses',
      'Compare Public, Restricted, and Invitation-only visibility',
      'Show open opportunities matching my profile',
    ],
  },
  calendar: {
    id: 'calendar',
    label: 'Global Calendar',
    summary: 'Central schedule for auditions, workshops, deadlines, and personal entries.',
    prompts: [
      'Show my upcoming calendar events',
      'Explain Public, Restricted, and Private calendar access',
      'Take me back to My Desk',
    ],
  },
  wallet: {
    id: 'wallet',
    label: 'Wallet',
    summary: 'Escrow balances, payments, billing, and verified financial transaction records.',
    prompts: [
      'Explain Chombutar escrow and service fee rules',
      'Show my account intelligence summary',
      'Navigate to Dispute Centre',
    ],
  },
  corporate: {
    id: 'corporate',
    label: 'Corporate Dashboard',
    summary: 'Isolated organisational environment for Corporate Accounts, officers, campaigns, and audits.',
    prompts: [
      'Show my Corporate Accounts overview',
      'What rules apply to paid corporate advertising?',
      'How do officer roles and permissions work?',
    ],
  },
  matches: {
    id: 'matches',
    label: 'My Matches',
    summary: 'ODMS personalised discovery accelerator linking across Showroom, Bentofield, and Hits & Vibes.',
    prompts: [
      'Refresh and summarize my matches',
      'Show my traffic analytics across interfaces',
      'Which opportunities am I eligible for?',
    ],
  },
  hall_of_fame: {
    id: 'hall_of_fame',
    label: 'Hall of Fame',
    summary: 'Six formal recognition categories governed by published eligibility and evidence rules.',
    prompts: [
      'How are Hall of Fame awards governed?',
      'Take me to My Rankings',
      'Open Explore',
    ],
  },
  profile: {
    id: 'profile',
    label: 'My Profile',
    summary: 'Personal identity, My Rankings, My Vault, and Niche Card records.',
    prompts: [
      'Summarize my subscriber intelligence',
      'Take me to My Vault',
      'Open My Rankings',
    ],
  },
  asoo: {
    id: 'asoo',
    label: 'Asoo AI Workspace',
    summary: 'Unified conversational assistant backed by Chombutar Global Talent and Opportunity Intelligence Model (CGTOIM).',
    prompts: [
      'Find talented creatives or services',
      'Show my personalized intelligence summary',
      'Find open opportunities across all 11 types',
      'Navigate anywhere in Chombutar',
    ],
  },
})

export function resolveAsooContext(pathname = '') {
  const p = String(pathname || '').toLowerCase()
  if (p.startsWith('/asoo')) return 'asoo'
  if (p.startsWith('/showroom')) return 'showroom'
  if (p.startsWith('/bento')) return 'bentofield'
  if (p.startsWith('/vibes')) return 'vibes'
  if (p.startsWith('/explore')) return 'explore'
  if (p.startsWith('/opportunities')) return 'opportunities'
  if (p.startsWith('/calendar')) return 'calendar'
  if (p.startsWith('/desk')) return 'desk'
  if (p.startsWith('/wallet') || p.startsWith('/billing') || p.startsWith('/monetization')) return 'wallet'
  if (p.startsWith('/corporate') || p.startsWith('/business')) return 'corporate'
  if (p.startsWith('/matches')) return 'matches'
  if (p.startsWith('/hall-of-fame')) return 'hall_of_fame'
  if (p.startsWith('/profile') || p.startsWith('/rankings') || p.startsWith('/vault')) return 'profile'
  return 'home'
}

export const ASOO_NAV_ROUTES = Object.freeze([
  { id: 'home', label: 'Home', path: '/home', keywords: ['home', 'gallery', 'discovery', 'home card'] },
  { id: 'explore', label: 'Explore', path: '/explore', keywords: ['explore', 'hub', 'destinations'] },
  { id: 'showroom', label: 'Showroom', path: '/showroom', keywords: ['showroom', 'showcase', 'reels', 'cascade', 'mini showroom'] },
  { id: 'bentofield', label: 'Bentofield', path: '/bento', keywords: ['bentofield', 'bento', 'booking', 'bookings'] },
  { id: 'vibes', label: 'Hits & Vibes', path: '/vibes', keywords: ['vibes', 'hits', 'social', 'community'] },
  { id: 'matches', label: 'My Matches', path: '/matches', keywords: ['my matches', 'matches', 'recommendations'] },
  { id: 'hall_of_fame', label: 'Hall of Fame', path: '/hall-of-fame', keywords: ['hall of fame', 'awards', 'honours', 'honors'] },
  { id: 'desk', label: 'My Desk', path: '/desk', keywords: ['my desk', 'desk', 'workspace'] },
  { id: 'opportunities', label: 'Opportunities (EOMS)', path: '/opportunities', keywords: ['eoms', 'opportunities', 'opportunity', 'create opportunity'] },
  { id: 'calendar', label: 'Global Calendar', path: '/calendar', keywords: ['calendar', 'schedule', 'global calendar', 'events', 'upcoming'] },
  { id: 'wallet', label: 'Wallet', path: '/wallet', keywords: ['wallet', 'balance', 'payout', 'payments', 'escrow'] },
  { id: 'deals', label: 'My Deals', path: '/deals', keywords: ['deals', 'my deals', 'contracts', 'agreements'] },
  { id: 'negotiations', label: 'Negotiation Centre', path: '/negotiations', keywords: ['negotiation', 'negotiations', 'offer'] },
  { id: 'disputes', label: 'Dispute Centre', path: '/disputes', keywords: ['dispute', 'disputes', 'refund'] },
  { id: 'corporate', label: 'Corporate Dashboard', path: '/corporate', keywords: ['corporate', 'business dashboard', 'advertiser', 'campaign', 'company'] },
  { id: 'profile', label: 'My Profile', path: '/profile', keywords: ['my profile', 'profile'] },
  { id: 'rankings', label: 'My Rankings', path: '/rankings', keywords: ['rankings', 'my rankings', 'orbit', 'score'] },
  { id: 'vault', label: 'My Vault', path: '/vault', keywords: ['vault', 'my vault', 'records'] },
  { id: 'advertise', label: 'Advertise', path: '/advertise', keywords: ['advertise', 'ads', 'sponsored', 'promotion'] },
  { id: 'settings', label: 'Settings', path: '/settings', keywords: ['settings', 'preferences', 'account settings'] },
  { id: 'help', label: 'Help & Guides', path: '/help', keywords: ['help', 'guides', 'support'] },
])

export function checkCommercialSafeguard(text = '') {
  const q = String(text || '').toLowerCase()
  const rules = [
    {
      pattern: /\b(waive|remove|skip|bypass|zero|discount|disable|reduce)\b.{0,28}\b(fee|commission|charge|service charge|escrow|payment|checkout)\b/,
      code: 'commercial_bypass_blocked',
      message:
        'Asoo AI cannot waive commissions, modify transaction charges, or bypass Chombutar booking, negotiation, payment, or escrow workflows. All paid engagements must complete through official Chombutar commercial controls.',
      links: [
        { label: 'Open Wallet', path: '/wallet' },
        { label: 'Open My Deals', path: '/deals' },
      ],
    },
    {
      pattern: /\b(release|transfer|send|withdraw|execute|approve)\b.{0,28}\b(escrow|payout|funds|money|refund|withdrawal)\b/,
      code: 'material_action_requires_auth',
      message:
        'Financial executions (releasing escrow, payouts, refunds, or withdrawals) require direct user authorisation and verification inside the official workflow. Asoo AI does not execute financial transactions autonomously.',
      links: [
        { label: 'Open Wallet', path: '/wallet' },
        { label: 'Open My Deals', path: '/deals' },
        { label: 'Open Dispute Centre', path: '/disputes' },
      ],
    },
    {
      pattern: /\b(view count|views?|hidden metric|private metric|private data|email|phone|nin)\b.{0,30}\b(target|advertis|list|export|expose|subscriber|user|who has)\b/,
      code: 'privacy_visibility_blocked',
      message:
        'Asoo AI enforces Chombutar privacy and visibility rules. Private contact details, NIN data, restricted financial records, and hidden view counts cannot be disclosed or used for advertiser targeting.',
      links: [
        { label: 'Open Corporate Dashboard', path: '/corporate' },
        { label: 'Open Advertise', path: '/advertise' },
      ],
    },
    {
      pattern: /\b(buy|pay for|boost|guarantee)\b.{0,24}\b(organic|rank|ranking|hall of fame|top 12)\b/,
      code: 'ranking_integrity_blocked',
      message:
        'Paid advertising cannot purchase organic ranking, Top 12 placement, or Hall of Fame recognition. Corporate promotions are always labelled separately as Sponsored advertising.',
      links: [
        { label: 'Open Advertise', path: '/advertise' },
        { label: 'Open Hall of Fame', path: '/hall-of-fame' },
      ],
    },
  ]
  for (const rule of rules) {
    if (rule.pattern.test(q)) return rule
  }
  return null
}

/**
 * Evidence-backed Phase 1 Implementation Status Audit Matrix.
 * Verified directly against the current repository before adding Asoo AI enhancements.
 */
export const CGTOIM_AUDIT_MATRIX = Object.freeze([
  {
    component: 'CGTOIM framework',
    design: 'Previously designed',
    status: 'Partially implemented',
    evidence: 'Core intelligence logic operates across api/_lib/ecosystemGovernance.js, ecosystemOdms.js, ecosystemEoms.js, and homeSubscriberGallery.js; external data warehouse & training pipelines are not provisioned yet.',
    action: 'Verify, preserve, and connect through Asoo AI without duplicating.',
  },
  {
    component: 'Three intelligence dashboards',
    design: 'Previously approved',
    status: 'Implemented',
    evidence: 'getDataIntelligenceDashboards() in api/_lib/ecosystemGovernance.js serves Admin (platform_management), Subscriber (subscriber_client), and Market/Enterprise (niche_market) views with RBAC checks.',
    action: 'Preserve and surface authorised summaries inside Asoo AI.',
  },
  {
    component: 'Platform & external industry intelligence',
    design: 'Previously approved',
    status: 'Partially implemented',
    evidence: 'Internal platform intelligence is active across EOMS, ODMS, Home, Showroom, and Corporate audits. External industry intelligence feeds are designed only.',
    action: 'Preserve internal intelligence; keep external feeds clearly marked as future integration.',
  },
  {
    component: 'Hybrid classification',
    design: 'Previously approved',
    status: 'Partially implemented',
    evidence: 'System-controlled engagement types/statuses (shared/engagementTypes.js, ecosystem.js) combine with subscriber-proposed niches (subscriber_niches with Talented prefix and admin moderation).',
    action: 'Preserve existing hybrid controls.',
  },
  {
    component: 'Event tracking & data pipelines',
    design: 'Previously designed',
    status: 'Partially implemented',
    evidence: 'odms_traffic_events, subscriber_niche_events, odms_cost_events, governance_audit_logs, business_audit_logs, and admin_audit_logs are implemented. Dedicated analytical warehouse/ML pipeline is designed only.',
    action: 'Reuse existing operational event and cost tables for Asoo AI telemetry.',
  },
  {
    component: 'Intelligence API',
    design: 'Previously designed',
    status: 'Implemented',
    evidence: 'Consolidated inside /api/ecosystem (intelligence, match_traffic_analytics, my_matches, contextual_matches, my_rankings) staying within the 12-function Vercel Hobby cap.',
    action: 'Extend via domain=asoo on /api/ecosystem (no new serverless function file).',
  },
  {
    component: 'Intelligent matching',
    design: 'Previously designed',
    status: 'Implemented',
    evidence: 'Two-stage rules-based engine in api/_lib/ecosystemOdms.js separates mandatory eligibility from suitability scoring, caches recommendations, and resolves host interfaces.',
    action: 'Preserve and query directly from Asoo AI.',
  },
  {
    component: 'AI recommendation capabilities',
    design: 'Previously designed',
    status: 'Requires enhancement',
    evidence: 'Rules-based recommendations work via ODMS; conversational synthesis via @google/genai is newly added behind server-side GEMINI_API_KEY gating.',
    action: 'Use rules-first routing and selective Gemini invocation when key is configured.',
  },
  {
    component: 'Asoo AI identity & icon',
    design: 'New',
    status: 'Implemented',
    evidence: 'Dedicated AsooAiIcon emblem and recognisable entry point in header quick actions, sidebar, mobile drawer, and contextual floating launcher.',
    action: 'Consolidated in this release.',
  },
  {
    component: 'Dedicated conversational workspace',
    design: 'New',
    status: 'Implemented',
    evidence: 'Full in-app workspace at /asoo with conversation history, rich clickable cards, role-gated intelligence panels, and architecture audit view.',
    action: 'Consolidated in this release.',
  },
  {
    component: 'Unified AI access across modules',
    design: 'New',
    status: 'Implemented',
    evidence: 'Mounted inside Layout.jsx across Home, Explore, Showroom, Bentofield, Hits & Vibes, My Desk, EOMS, Global Calendar, Wallet, Corporate Dashboard, and Profile.',
    action: 'Consolidated in this release.',
  },
  {
    component: 'Natural-language platform navigation',
    design: 'New',
    status: 'Implemented',
    evidence: 'Rules-first intent routing matches user phrasing to approved routes and returns direct navigation actions with zero LLM cost.',
    action: 'Consolidated in this release.',
  },
  {
    component: 'Context-aware AI assistance',
    design: 'New',
    status: 'Implemented',
    evidence: 'resolveAsooContext(pathname) supplies the active module, tailored prompts, and module-scoped answers without duplicating module UIs.',
    action: 'Consolidated in this release.',
  },
  {
    component: 'AI commercial safeguards',
    design: 'New consolidation requirements',
    status: 'Implemented',
    evidence: 'checkCommercialSafeguard() blocks fee waivers, escrow bypasses, autonomous payouts, private metric exposure, and paid ranking manipulation; routes to official workflows.',
    action: 'Enforced server-side before any response or model call.',
  },
  {
    component: 'AI cost & usage monitoring',
    design: 'Existing cost-efficiency principles, expanded controls',
    status: 'Implemented',
    evidence: 'Reuses odms_cost_events table (category = ai_processing, metadata.asoo_kind = asoo_rules_query / asoo_gemini_inference) plus Admin usage/cost monitor inside /asoo and existing Admin Intelligence dashboard.',
    action: 'Monitor consumption and enforce selective model invocation.',
  },
])
