// Shared domain specification constants for ChombuTar Consolidated Architecture
// (Second Brainstorming Session — 25 December 2026).
// Keeps server validation, DB enums, and UI labels in strict lockstep.
// Items marked CONFIGURABLE / PROPOSED / PENDING retain editable defaults
// and are NEVER hard-coded as unchangeable business policy.

import { ENGAGEMENT_TYPES } from './engagementTypes.js'

const ENGAGEMENT_LABEL_TO_KEY = Object.freeze({
  'Paid Booking': 'paid_booking',
  'Collaboration': 'collaboration',
  'Sponsorship': 'sponsorship',
  'Hire': 'hire',
  'Volunteer / Exposure': 'volunteer_exposure',
  'Post a Challenge': 'post_challenge',
  'Mentorship / Coaching': 'mentor_coaching',
  'Audition / Tryout': 'audition_tryout',
  'Workshop / Masterclass': 'workshop_masterclass',
  'Exhibition / Showcase': 'exhibition_showcase',
  'Investment / Partnership': 'investment_partnership',
})

export const ECOSYSTEM_ENGAGEMENT_TYPES = Object.freeze(
  ENGAGEMENT_TYPES.map((label) => ({
    key: ENGAGEMENT_LABEL_TO_KEY[label] || label.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    label,
  })),
)

export const ENGAGEMENT_TYPE_KEYS = Object.freeze(ECOSYSTEM_ENGAGEMENT_TYPES.map((t) => t.key))
export const ENGAGEMENT_TYPE_LABELS = Object.freeze(
  Object.fromEntries(ECOSYSTEM_ENGAGEMENT_TYPES.map((t) => [t.key, t.label])),
)

// Part III §9.1 — Operational families (internal grouping only; never replace the 11 types)
export const ENGAGEMENT_FAMILIES = Object.freeze({
  transactional: ['paid_booking', 'hire', 'sponsorship', 'investment_partnership'],
  programme_based: ['post_challenge', 'volunteer_exposure', 'mentor_coaching', 'audition_tryout', 'workshop_masterclass', 'exhibition_showcase'],
  collaborative: ['collaboration'],
})

// Part I §2 — Initiation channels (APPROVED)
export const INITIATION_CHANNELS = Object.freeze([
  { key: 'subscriber_client', label: 'Subscriber / Client' },
  { key: 'chombutar', label: 'ChombuTar-initiated' },
  { key: 'hybrid', label: 'Hybrid (ChombuTar + Partner)' },
])
export const INITIATION_CHANNEL_KEYS = new Set(INITIATION_CHANNELS.map((c) => c.key))

// Part I §3 — Involvement levels (PROPOSED classification; non-binding until accepted)
export const INVOLVEMENT_LEVELS = Object.freeze([
  { key: 'facilitator', label: 'Facilitator' },
  { key: 'administrator', label: 'Administrator' },
  { key: 'transaction_facilitator', label: 'Transaction Facilitator' },
  { key: 'organiser', label: 'Organiser' },
  { key: 'strategic_partner', label: 'Strategic Partner' },
])
export const INVOLVEMENT_LEVEL_KEYS = new Set(INVOLVEMENT_LEVELS.map((l) => l.key))

// Part III §10.1 — Common EOMS opportunity lifecycle statuses (APPROVED)
export const OPPORTUNITY_STATUSES = Object.freeze([
  { key: 'draft', label: 'Draft' },
  { key: 'published', label: 'Published' },
  { key: 'applications_closed', label: 'Applications Closed' },
  { key: 'under_review', label: 'Under Review' },
  { key: 'selection_negotiation', label: 'Selection / Negotiation' },
  { key: 'active', label: 'Active' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'archived', label: 'Archived' },
])
export const OPPORTUNITY_STATUS_KEYS = new Set(OPPORTUNITY_STATUSES.map((s) => s.key))

// Flexible status transitions (not every type passes through every status)
export const OPPORTUNITY_TRANSITIONS = Object.freeze({
  draft: ['published', 'cancelled', 'archived'],
  published: ['applications_closed', 'under_review', 'selection_negotiation', 'active', 'cancelled', 'suspended', 'archived'],
  applications_closed: ['published', 'under_review', 'selection_negotiation', 'active', 'cancelled', 'suspended', 'archived'],
  under_review: ['selection_negotiation', 'active', 'applications_closed', 'cancelled', 'suspended', 'archived'],
  selection_negotiation: ['active', 'under_review', 'applications_closed', 'cancelled', 'suspended', 'archived'],
  active: ['completed', 'cancelled', 'suspended'],
  completed: ['archived'],
  cancelled: ['archived'],
  suspended: ['published', 'under_review', 'active', 'cancelled', 'archived'],
  archived: [],
})

// Part VII §28.2 — ODMS behaviour per EOMS status
export const ODMS_STATUS_BEHAVIOUR = Object.freeze({
  draft: 'no_public_recommendations',
  published: 'eligible_for_matching',
  applications_closed: 'stop_new_recommendations',
  under_review: 'selection_workflow_only',
  selection_negotiation: 'shortlisted_and_invitations_only',
  active: 'open_positions_only',
  completed: 'remove_from_active',
  cancelled: 'withdraw_and_notify',
  suspended: 'temporarily_remove_and_notify',
  archived: 'history_only',
})

// Part III §10.3 — Visibility decoupled from eligibility (APPROVED)
export const OPPORTUNITY_VISIBILITIES = Object.freeze([
  { key: 'public', label: 'Public', description: 'Discoverable by the public, subject to eligibility rules.' },
  { key: 'restricted', label: 'Restricted', description: 'Discoverable only by authorised or defined groups.' },
  { key: 'invitation_only', label: 'Invitation-only', description: 'Available only to invited users or participants.' },
])
export const OPPORTUNITY_VISIBILITY_KEYS = new Set(OPPORTUNITY_VISIBILITIES.map((v) => v.key))

// Part VII §23.2 — 12 user-facing participation statuses (distinct from EOMS lifecycle statuses)
export const PARTICIPATION_STATUSES = Object.freeze([
  { key: 'saved', label: 'Saved' },
  { key: 'interested', label: 'Interested' },
  { key: 'applied', label: 'Applied' },
  { key: 'invited', label: 'Invited' },
  { key: 'under_review', label: 'Under Review' },
  { key: 'shortlisted', label: 'Shortlisted' },
  { key: 'negotiation', label: 'Negotiation' },
  { key: 'selected', label: 'Selected' },
  { key: 'not_selected', label: 'Not Selected' },
  { key: 'withdrawn', label: 'Withdrawn' },
  { key: 'declined', label: 'Declined' },
  { key: 'expired', label: 'Expired' },
])
export const PARTICIPATION_STATUS_KEYS = new Set(PARTICIPATION_STATUSES.map((s) => s.key))

// Part III §12 — 11 engagement-specific workflows (with separate Investment & Partnership branches)
export const ENGAGEMENT_WORKFLOWS = Object.freeze({
  paid_booking: [
    'Booking request or opportunity created', 'Talent discovered or matched', 'Availability established',
    'Talent selected', 'Fee, deliverables and timeline negotiated', 'Agreement recorded',
    'Payment or escrow initiated where applicable', 'Service delivered', 'Delivery confirmed or disputed',
    'Engagement closed and eligible ratings recorded',
  ],
  collaboration: [
    'Collaboration call published', 'Requirements and desired contributions defined', 'Applications or invitations received',
    'Participants selected and team formed', 'Roles and responsibilities agreed', 'IP, ownership and revenue-sharing agreed',
    'Collaboration agreement recorded', 'Milestones and contributions tracked', 'Final output produced and verified',
    'Engagement closed and eligible ratings recorded',
  ],
  hire: [
    'Vacancy and job description published', 'Employment conditions disclosed', 'Applications received',
    'Screening and interviews conducted', 'Candidate selected', 'Employment terms communicated', 'Recruitment outcome recorded',
  ],
  sponsorship: [
    'Sponsorship requirements and objectives defined', 'Sponsor discovery or outreach', 'Proposals or invitations submitted',
    'Proposals evaluated', 'Sponsorship package negotiated', 'Agreement recorded',
    'Financial and non-financial commitments delivered', 'Benefits and obligations verified', 'Engagement closed and eligible ratings recorded',
  ],
  volunteer_exposure: [
    'Opportunity published with responsibilities, duration and benefits', 'Applications received', 'Participants selected',
    'Participation terms disclosed', 'Activities undertaken', 'Participation verified', 'Recognition recorded where justified', 'Engagement closed',
  ],
  post_challenge: [
    'Challenge objectives and rules published', 'Eligibility and judging criteria disclosed', 'Registration completed',
    'Submissions received', 'Submissions screened', 'Evaluation conducted', 'Winners or selected participants identified',
    'Prizes and recognition administered', 'Results recorded',
  ],
  mentor_coaching: [
    'Mentor and mentee profiles made available', 'Matching or selection conducted', 'Objectives and expectations agreed',
    'Duration, sessions and financial terms agreed', 'Sessions conducted', 'Progress recorded', 'Completion and feedback recorded',
  ],
  audition_tryout: [
    'Criteria published', 'Registration and screening', 'Audition scheduled', 'Audition or assessment conducted',
    'Shortlisting or callbacks', 'Selection decision', 'Offer or invitation issued', 'Outcome recorded',
  ],
  workshop_masterclass: [
    'Objectives, content and facilitator information published', 'Registration and payment where applicable',
    'Schedule confirmed', 'Programme delivered', 'Attendance and assessment recorded where applicable',
    'Completion recorded', 'Certificate issued only where justified',
  ],
  exhibition_showcase: [
    'Objectives and terms published', 'Applications received', 'Participants selected',
    'Arrangements and preparation completed', 'Exhibition or showcase delivered',
    'Attendance and connections recorded', 'Opportunities generated and outcomes documented', 'Engagement closed',
  ],
  investment_partnership: {
    investment: [
      'Investment opportunity or project details submitted', 'Completeness and eligibility screening', 'Investor discovery',
      'Introductions and preliminary discussions', 'Due diligence by the relevant parties', 'Terms negotiated',
      'Agreements executed', 'Funding or contributions made', 'Milestones and ongoing commitments recorded',
    ],
    partnership: [
      'Partnership proposal submitted', 'Potential partners identified', 'Objectives and mutual interests established',
      'Responsibilities and contributions negotiated', 'Agreement executed', 'Activities and milestones managed',
      'Performance and completion recorded',
    ],
  },
})

// Part V §17.1 & §17.3 — Multiple verified roles & initial role-based initiation matrix
export const VERIFIED_ROLE_TYPES = Object.freeze([
  'talent', 'employer', 'business_owner', 'investor', 'organiser',
])
export const VERIFIED_ROLE_TYPE_SET = new Set(VERIFIED_ROLE_TYPES)

// 'permitted' | 'conditional' | 'denied'
export const ROLE_INITIATION_MATRIX = Object.freeze({
  paid_booking:           { talent: 'permitted',   client: 'permitted', external_organiser: 'conditional', chombutar: 'permitted' },
  collaboration:          { talent: 'permitted',   client: 'permitted', external_organiser: 'permitted',   chombutar: 'permitted' },
  hire:                   { talent: 'conditional', client: 'permitted', external_organiser: 'conditional', chombutar: 'permitted' },
  sponsorship:            { talent: 'permitted',   client: 'permitted', external_organiser: 'conditional', chombutar: 'permitted' },
  volunteer_exposure:     { talent: 'permitted',   client: 'permitted', external_organiser: 'permitted',   chombutar: 'permitted' },
  post_challenge:         { talent: 'permitted',   client: 'permitted', external_organiser: 'permitted',   chombutar: 'permitted' },
  mentor_coaching:        { talent: 'permitted',   client: 'permitted', external_organiser: 'conditional', chombutar: 'permitted' },
  audition_tryout:        { talent: 'conditional', client: 'permitted', external_organiser: 'permitted',   chombutar: 'permitted' },
  workshop_masterclass:   { talent: 'permitted',   client: 'permitted', external_organiser: 'permitted',   chombutar: 'permitted' },
  exhibition_showcase:    { talent: 'permitted',   client: 'permitted', external_organiser: 'permitted',   chombutar: 'permitted' },
  investment_partnership: { talent: 'conditional', client: 'permitted', external_organiser: 'conditional', chombutar: 'permitted' },
})

// Part V §17.4 — 9 separate permission domains (publishing NEVER implies all 9)
export const PERMISSION_DOMAINS = Object.freeze([
  { key: 'opportunity_publish', label: 'Opportunity creation & publication' },
  { key: 'participant_management', label: 'Applications & participant management' },
  { key: 'screening_selection', label: 'Screening & selection' },
  { key: 'negotiation_agreement', label: 'Negotiation & agreement administration' },
  { key: 'financial_escrow', label: 'Financial & escrow operations' },
  { key: 'judging_assessment', label: 'Judging & assessment' },
  { key: 'completion_verification', label: 'Completion verification' },
  { key: 'rating_feedback', label: 'Rating & feedback' },
  { key: 'recognition_submission', label: 'Niche Card recognition submission & approval' },
])
export const PERMISSION_DOMAIN_KEYS = new Set(PERMISSION_DOMAINS.map((p) => p.key))

// Part II §6–8 — Programmes & Global Calendar
export const PROGRAMME_OWNERSHIP_MODELS = Object.freeze([
  { key: 'chombutar_owned', label: 'ChombuTar-owned' },
  { key: 'jointly_organised', label: 'Jointly organised' },
  { key: 'partner_led', label: 'Partner-led' },
])
export const PROGRAMME_OWNERSHIP_KEYS = new Set(PROGRAMME_OWNERSHIP_MODELS.map((m) => m.key))

export const CALENDAR_LISTING_TYPES = Object.freeze([
  ...PROGRAMME_OWNERSHIP_MODELS,
  { key: 'external_listing', label: 'External Event (Discovery Only)' },
])
export const CALENDAR_LISTING_KEYS = new Set(CALENDAR_LISTING_TYPES.map((t) => t.key))

export const PROGRAMME_STATUSES = Object.freeze([
  { key: 'proposed', label: 'Proposed', note: 'Feasibility/interest stage — delivery not yet confirmed.' },
  { key: 'open_for_registration', label: 'Open for Registration', note: 'Essential registration arrangements secured.' },
  { key: 'confirmed', label: 'Confirmed', note: 'Formally approved, scheduled and resourced.' },
])
export const PROGRAMME_STATUS_KEYS = new Set(PROGRAMME_STATUSES.map((s) => s.key))

export const GEOGRAPHIC_SCOPES = Object.freeze([
  { key: 'city_local', label: 'City / Local' },
  { key: 'regional_state', label: 'Regional / State' },
  { key: 'national', label: 'National' },
  { key: 'multinational', label: 'Multinational' },
  { key: 'continental', label: 'Continental' },
  { key: 'global_online', label: 'Global / Online' },
])
export const GEOGRAPHIC_SCOPE_KEYS = new Set(GEOGRAPHIC_SCOPES.map((g) => g.key))

export const DELIVERY_MODES = Object.freeze([
  { key: 'physical', label: 'Physical' },
  { key: 'virtual', label: 'Virtual' },
  { key: 'hybrid', label: 'Hybrid' },
])
export const DELIVERY_MODE_KEYS = new Set(DELIVERY_MODES.map((d) => d.key))

// Part IV §13.1 — Five-star scale
export const RATING_SCALE_LABELS = Object.freeze({
  5: 'Exceptional',
  4: 'Very good',
  3: 'Satisfactory',
  2: 'Below expectations',
  1: 'Poor',
})

// Part IV §14 — Approved criteria & weightings for ALL 11 engagement types (sum = 100 each)
export const RATING_CRITERIA = Object.freeze({
  paid_booking: {
    client_rates_talent: {
      label: 'Client rates talent',
      criteria: [
        { key: 'service_quality', label: 'Quality of service and delivery', weight: 35 },
        { key: 'requirements_fulfilment', label: 'Fulfilment of requirements', weight: 25 },
        { key: 'professionalism', label: 'Professionalism and conduct', weight: 15 },
        { key: 'timeliness', label: 'Timeliness and punctuality', weight: 15 },
        { key: 'communication', label: 'Communication and cooperation', weight: 10 },
      ],
    },
    talent_rates_client: {
      label: 'Talent rates client',
      criteria: [
        { key: 'payment_fulfilment', label: 'Payment fulfilment', weight: 30 },
        { key: 'clarity_of_requirements', label: 'Clarity of requirements and instructions', weight: 20 },
        { key: 'professionalism_respect', label: 'Professionalism and respect', weight: 20 },
        { key: 'communication', label: 'Communication and cooperation', weight: 15 },
        { key: 'client_timeliness', label: 'Timeliness and fulfilment of client responsibilities', weight: 15 },
      ],
    },
  },
  collaboration: {
    peer_rates_peer: {
      label: 'Collaborators rate one another (role-relative)',
      criteria: [
        { key: 'contribution_quality', label: 'Contribution quality', weight: 30 },
        { key: 'assigned_responsibilities', label: 'Fulfilment of assigned responsibilities', weight: 25 },
        { key: 'cooperation_teamwork', label: 'Cooperation and teamwork', weight: 20 },
        { key: 'reliability_timeliness', label: 'Reliability and timeliness', weight: 15 },
        { key: 'communication_professionalism', label: 'Communication and professionalism', weight: 10 },
      ],
    },
  },
  hire: {
    candidate_rates_employer: {
      label: 'Candidate rates employer / recruiter (recruitment only)',
      criteria: [
        { key: 'job_transparency', label: 'Transparency of job description and employment terms', weight: 25 },
        { key: 'recruitment_fairness', label: 'Fairness and professionalism of recruitment', weight: 25 },
        { key: 'communication_feedback', label: 'Communication and feedback', weight: 20 },
        { key: 'decision_timeliness', label: 'Timeliness of decisions', weight: 15 },
        { key: 'respectful_treatment', label: 'Respectful treatment', weight: 15 },
      ],
    },
    employer_rates_candidate: {
      label: 'Employer rates candidate (recruitment only)',
      criteria: [
        { key: 'application_accuracy', label: 'Accuracy and honesty of application information', weight: 25 },
        { key: 'qualifications_relevance', label: 'Relevance of demonstrated qualifications and experience', weight: 25 },
        { key: 'recruitment_professionalism', label: 'Professionalism during recruitment', weight: 20 },
        { key: 'communication_responsiveness', label: 'Communication and responsiveness', weight: 15 },
        { key: 'compliance', label: 'Compliance with reasonable recruitment requirements', weight: 15 },
      ],
    },
  },
  sponsorship: {
    recipient_rates_sponsor: {
      label: 'Recipient rates sponsor',
      criteria: [
        { key: 'commitment_fulfilment', label: 'Fulfilment of financial and non-financial commitments', weight: 35 },
        { key: 'support_timeliness', label: 'Timeliness of support', weight: 20 },
        { key: 'terms_clarity', label: 'Transparency and clarity of terms', weight: 20 },
        { key: 'communication', label: 'Communication and cooperation', weight: 15 },
        { key: 'professionalism', label: 'Professionalism and respect', weight: 10 },
      ],
    },
    sponsor_rates_recipient: {
      label: 'Sponsor rates recipient',
      criteria: [
        { key: 'obligations_fulfilment', label: 'Fulfilment of obligations', weight: 30 },
        { key: 'resource_use', label: 'Proper use of resources, where applicable', weight: 25 },
        { key: 'agreed_benefits', label: 'Delivery of agreed benefits and visibility', weight: 20 },
        { key: 'communication_reporting', label: 'Communication and reporting', weight: 15 },
        { key: 'accountability', label: 'Professionalism and accountability', weight: 10 },
      ],
    },
  },
  volunteer_exposure: {
    organisation_rates_volunteer: {
      label: 'Organisation rates volunteer',
      criteria: [
        { key: 'responsibilities', label: 'Fulfilment of responsibilities', weight: 30 },
        { key: 'commitment', label: 'Commitment and participation', weight: 25 },
        { key: 'contribution_quality', label: 'Contribution quality', weight: 20 },
        { key: 'reliability', label: 'Reliability and timeliness', weight: 15 },
        { key: 'teamwork', label: 'Communication and teamwork', weight: 10 },
      ],
    },
    volunteer_rates_organisation: {
      label: 'Volunteer rates organisation',
      criteria: [
        { key: 'promised_benefits', label: 'Promised benefits and exposure', weight: 25 },
        { key: 'clarity_responsibilities', label: 'Clarity of responsibilities', weight: 25 },
        { key: 'respectful_conditions', label: 'Respectful treatment and working conditions', weight: 20 },
        { key: 'organisation_coordination', label: 'Organisation and coordination', weight: 15 },
        { key: 'communication_support', label: 'Communication and support', weight: 15 },
      ],
    },
  },
  post_challenge: {
    organiser_rates_participant: {
      label: 'Organiser rates participant',
      criteria: [
        { key: 'rules_compliance', label: 'Compliance with challenge rules', weight: 25 },
        { key: 'submission_quality', label: 'Submission quality', weight: 30 },
        { key: 'originality', label: 'Originality and creativity', weight: 20 },
        { key: 'timeliness', label: 'Timeliness', weight: 15 },
        { key: 'communication', label: 'Professionalism and communication', weight: 10 },
      ],
    },
    participant_rates_organiser: {
      label: 'Participant rates organiser',
      criteria: [
        { key: 'judging_fairness', label: 'Fairness and transparency of judging', weight: 30 },
        { key: 'rules_consistency', label: 'Clarity and consistency of rules', weight: 25 },
        { key: 'administration', label: 'Administration', weight: 20 },
        { key: 'communication_feedback', label: 'Communication and feedback', weight: 15 },
        { key: 'prize_fulfilment', label: 'Fulfilment of promised prizes and recognition', weight: 10 },
      ],
    },
  },
  mentor_coaching: {
    mentee_rates_mentor: {
      label: 'Mentee rates mentor',
      criteria: [
        { key: 'guidance_quality', label: 'Guidance quality and relevance', weight: 30 },
        { key: 'commitment_preparation', label: 'Commitment and preparation', weight: 25 },
        { key: 'accessibility', label: 'Communication and accessibility', weight: 20 },
        { key: 'session_fulfilment', label: 'Fulfilment of sessions', weight: 15 },
        { key: 'professionalism', label: 'Professionalism and respect', weight: 10 },
      ],
    },
    mentor_rates_mentee: {
      label: 'Mentor rates mentee',
      criteria: [
        { key: 'commitment', label: 'Commitment and participation', weight: 30 },
        { key: 'preparation', label: 'Preparation and engagement', weight: 25 },
        { key: 'responsiveness', label: 'Responsiveness to guidance', weight: 20 },
        { key: 'responsibilities', label: 'Fulfilment of responsibilities', weight: 15 },
        { key: 'communication', label: 'Communication and professionalism', weight: 10 },
      ],
    },
  },
  audition_tryout: {
    organiser_rates_applicant: {
      label: 'Organiser rates applicant',
      criteria: [
        { key: 'demonstrated_skill', label: 'Demonstrated skill and suitability against published criteria', weight: 35 },
        { key: 'compliance', label: 'Compliance with requirements', weight: 25 },
        { key: 'preparation', label: 'Preparation', weight: 15 },
        { key: 'professionalism', label: 'Professionalism', weight: 15 },
        { key: 'communication', label: 'Communication', weight: 10 },
      ],
    },
    applicant_rates_organiser: {
      label: 'Applicant rates organiser',
      criteria: [
        { key: 'assessment_fairness', label: 'Assessment fairness and transparency', weight: 30 },
        { key: 'requirements_clarity', label: 'Clarity of requirements', weight: 25 },
        { key: 'professionalism', label: 'Professionalism and respect', weight: 20 },
        { key: 'scheduling', label: 'Organisation and scheduling', weight: 15 },
        { key: 'communication_feedback', label: 'Communication and feedback', weight: 10 },
      ],
    },
  },
  workshop_masterclass: {
    participant_rates_facilitator: {
      label: 'Participant rates facilitator / organiser',
      criteria: [
        { key: 'instruction_quality', label: 'Instruction quality and relevance', weight: 30 },
        { key: 'subject_knowledge', label: 'Subject knowledge and competence', weight: 25 },
        { key: 'preparation', label: 'Organisation and preparation', weight: 20 },
        { key: 'interaction', label: 'Communication and interaction', weight: 15 },
        { key: 'objectives_delivery', label: 'Delivery of advertised learning objectives', weight: 10 },
      ],
    },
    facilitator_rates_participant: {
      label: 'Facilitator rates participant',
      criteria: [
        { key: 'attendance', label: 'Attendance and participation', weight: 25 },
        { key: 'engagement', label: 'Engagement and contribution', weight: 25 },
        { key: 'preparation', label: 'Preparation', weight: 20 },
        { key: 'rules_compliance', label: 'Compliance with programme rules', weight: 15 },
        { key: 'cooperation', label: 'Professionalism and cooperation', weight: 15 },
      ],
    },
  },
  exhibition_showcase: {
    organiser_rates_exhibitor: {
      label: 'Organiser rates exhibitor',
      criteria: [
        { key: 'presentation_quality', label: 'Presentation quality and relevance', weight: 30 },
        { key: 'compliance', label: 'Compliance with requirements', weight: 25 },
        { key: 'preparation', label: 'Preparation', weight: 20 },
        { key: 'audience_interaction', label: 'Professionalism and audience interaction', weight: 15 },
        { key: 'timeliness', label: 'Timeliness and cooperation', weight: 10 },
      ],
    },
    exhibitor_rates_organiser: {
      label: 'Exhibitor rates organiser',
      criteria: [
        { key: 'arrangements', label: 'Organisation and arrangements', weight: 30 },
        { key: 'promised_facilities', label: 'Promised facilities and benefits', weight: 25 },
        { key: 'fair_treatment', label: 'Fair treatment and selection', weight: 20 },
        { key: 'audience_opportunities', label: 'Audience and industry engagement opportunities', weight: 15 },
        { key: 'communication_support', label: 'Communication and support', weight: 10 },
      ],
    },
  },
  investment_partnership: {
    recipient_rates_investor: {
      label: 'Investment recipient / business rates investor',
      criteria: [
        { key: 'commitment_fulfilment', label: 'Fulfilment of financial and resource commitments', weight: 30 },
        { key: 'terms_transparency', label: 'Transparency of terms', weight: 25 },
        { key: 'timeliness', label: 'Timeliness', weight: 20 },
        { key: 'communication', label: 'Communication and cooperation', weight: 15 },
        { key: 'professionalism', label: 'Professionalism and respect', weight: 10 },
      ],
    },
    investor_rates_recipient: {
      label: 'Investor rates recipient / business',
      criteria: [
        { key: 'info_transparency', label: 'Information transparency and accuracy', weight: 30 },
        { key: 'obligations_fulfilment', label: 'Fulfilment of business / project obligations', weight: 25 },
        { key: 'accountability_reporting', label: 'Accountability and reporting', weight: 20 },
        { key: 'communication', label: 'Communication and cooperation', weight: 15 },
        { key: 'integrity', label: 'Professionalism and integrity', weight: 10 },
      ],
    },
    partner_rates_partner: {
      label: 'Partnership: each partner rates the other',
      criteria: [
        { key: 'commitments', label: 'Fulfilment of responsibilities and commitments', weight: 30 },
        { key: 'resource_contribution', label: 'Resource and expertise contribution', weight: 25 },
        { key: 'cooperation', label: 'Cooperation and collaboration', weight: 20 },
        { key: 'communication_transparency', label: 'Communication and transparency', weight: 15 },
        { key: 'reliability', label: 'Reliability and professionalism', weight: 10 },
      ],
    },
  },
})

export function computeWeightedRating(engagementType, roleDirection, scores = {}) {
  const typeDef = RATING_CRITERIA[engagementType]
  if (!typeDef) throw new Error('Unsupported engagement type for rating.')
  const branch = typeDef[roleDirection]
  if (!branch) throw new Error('Unsupported rating role direction.')
  let weightedSum = 0
  let totalWeight = 0
  const normalizedScores = {}
  for (const c of branch.criteria) {
    const val = Number(scores[c.key])
    if (!Number.isInteger(val) || val < 1 || val > 5) {
      throw new Error(`Provide an integer star rating (1–5) for "${c.label}".`)
    }
    normalizedScores[c.key] = val
    weightedSum += val * c.weight
    totalWeight += c.weight
  }
  const overall = Math.round((weightedSum / totalWeight) * 100) / 100
  return { overall, normalizedScores, totalWeight }
}

// Part IV §13.5 — Configurable sample thresholds helper
export const DEFAULT_RATING_THRESHOLDS = Object.freeze({
  ratingWindowDays: 14,
  countOnlyMax: 2,        // 1–2: show count only, do not prominently display average
  lowSampleMax: 4,        // 3–4: show average with low-sample warning
  normalMin: 5,           // 5+: show average and count normally
})

export function classifyRatingDisplay(count, average, thresholds = DEFAULT_RATING_THRESHOLDS) {
  const n = Math.max(0, Number(count) || 0)
  const avg = Number.isFinite(Number(average)) ? Math.round(Number(average) * 100) / 100 : null
  if (n === 0) return { mode: 'none', count: 0, average: null, warning: null }
  if (n <= thresholds.countOnlyMax) {
    return { mode: 'count_only', count: n, average: null, warning: 'Too few ratings to display an average.' }
  }
  if (n <= thresholds.lowSampleMax) {
    return { mode: 'low_sample', count: n, average: avg, warning: 'Low sample size — interpret with caution.' }
  }
  return { mode: 'normal', count: n, average: avg, warning: null }
}

// Part VII §20.3 & §20.5 — ODMS eligibility & 4 match categories (NO public percentages)
export const ELIGIBILITY_STATES = Object.freeze([
  { key: 'eligible', label: 'Eligible' },
  { key: 'eligibility_not_confirmed', label: 'Eligibility not confirmed' },
  { key: 'not_eligible', label: 'Not eligible' },
])

export const MATCH_CATEGORIES = Object.freeze([
  { key: 'excellent', label: 'Excellent Match' },
  { key: 'strong', label: 'Strong Match' },
  { key: 'relevant', label: 'Relevant Match' },
  { key: 'limited', label: 'Limited Match' },
])

// Configurable initial thresholds (Part XII §43 — must remain editable via Admin config)
export const DEFAULT_MATCH_THRESHOLDS = Object.freeze({
  excellentMin: 80,
  strongMin: 60,
  relevantMin: 40,
})

export function categorizeMatchScore(score, thresholds = DEFAULT_MATCH_THRESHOLDS) {
  const s = Number(score) || 0
  if (s >= thresholds.excellentMin) return 'excellent'
  if (s >= thresholds.strongMin) return 'strong'
  if (s >= thresholds.relevantMin) return 'relevant'
  return 'limited'
}

export const MATCH_CATEGORY_LABELS = Object.freeze({
  excellent: 'Excellent Match',
  strong: 'Strong Match',
  relevant: 'Relevant Match',
  limited: 'Limited Match',
})

// Part VII §21.1 — 5 My Matches sections
export const MY_MATCHES_SECTIONS = Object.freeze([
  { key: 'best_matches', label: 'Best Matches' },
  { key: 'new_matches', label: 'New Matches' },
  { key: 'adjacent_opportunities', label: 'Adjacent Opportunities' },
  { key: 'discovery', label: 'Discovery' },
  { key: 'invitations', label: 'Invitations' },
])

// Part VII §22.1 & §22.3 — Preference levels & feedback actions
export const PREFERENCE_LEVELS = Object.freeze([
  { key: 'essential', label: 'Essential requirements' },
  { key: 'preferred', label: 'Preferred conditions' },
  { key: 'open_to_opportunities', label: 'Open to opportunities' },
])

export const MATCH_FEEDBACK_ACTIONS = Object.freeze([
  { key: 'interested', label: 'Interested' },
  { key: 'not_interested', label: 'Not interested' },
  { key: 'not_relevant', label: 'Not relevant' },
  { key: 'already_applied', label: 'Already applied' },
  { key: 'save_for_later', label: 'Save for later' },
  { key: 'do_not_recommend_similar', label: 'Do not recommend similar opportunities' },
])
export const MATCH_FEEDBACK_KEYS = new Set(MATCH_FEEDBACK_ACTIONS.map((a) => a.key))

// Part VII §25 — Notification categories, priorities, frequencies, deadlines
export const ODMS_NOTIFICATION_CATEGORIES = Object.freeze([
  { key: 'new_matches', label: 'New Matches' },
  { key: 'invitations', label: 'Invitations' },
  { key: 'application_updates', label: 'Application Updates' },
  { key: 'deadline_alerts', label: 'Deadline Alerts' },
  { key: 'opportunity_changes', label: 'Opportunity Changes' },
])
export const NOTIFICATION_PRIORITIES = Object.freeze(['critical', 'important', 'informational'])
export const NOTIFICATION_FREQUENCIES = Object.freeze([
  { key: 'immediate', label: 'Immediate' },
  { key: 'daily_digest', label: 'Daily digest' },
  { key: 'weekly_digest', label: 'Weekly digest' },
  { key: 'off', label: 'Off' },
])
export const DEADLINE_REMINDER_OFFSETS = Object.freeze([
  { key: '7d', label: '7 days before closing', hours: 168 },
  { key: '3d', label: '3 days before closing', hours: 72 },
  { key: '24h', label: '24 hours before closing', hours: 24 },
  { key: 'final', label: 'Final reminder (3 hours before closing)', hours: 3 },
])

// Part VII §27.5 — 9-stage measurement funnel
export const ODMS_FUNNEL_STAGES = Object.freeze([
  { key: 'generated', label: 'Generated' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'viewed', label: 'Viewed' },
  { key: 'interested', label: 'Interested' },
  { key: 'application', label: 'Application' },
  { key: 'selection', label: 'Selection' },
  { key: 'agreement', label: 'Agreement' },
  { key: 'active_engagement', label: 'Active Engagement' },
  { key: 'completed_engagement', label: 'Completed Engagement' },
])

// Part VIII §32.2 — 5 recognition distinctions (strictly distinct)
export const RECOGNITION_DISTINCTIONS = Object.freeze([
  { key: 'attendance', label: 'Attendance', note: 'Participation attended — not proof of competence.' },
  { key: 'completion', label: 'Completion', note: 'Programme completed — not automatic accreditation.' },
  { key: 'assessed_competence', label: 'Assessed competence', note: 'Verified against published assessment criteria.' },
  { key: 'achievement', label: 'Achievement', note: 'Specific competitive or milestone achievement.' },
  { key: 'institutional_recognition', label: 'Institutional recognition', note: 'Jointly stamped/authenticated with an authorised partner institution.' },
])
export const RECOGNITION_DISTINCTION_KEYS = new Set(RECOGNITION_DISTINCTIONS.map((d) => d.key))

// Part IX §34 — 6 approved Hall of Fame categories
export const HALL_OF_FAME_CATEGORIES = Object.freeze([
  { key: 'overall_top_talents', label: 'Overall Top Talents', description: 'Exceptional multi-dimensional verified impact across ChombuTar.' },
  { key: 'niche_champions', label: 'Niche Champions', description: 'Leading verified contributors within specific registered niches.' },
  { key: 'competition_champions', label: 'Competition Champions', description: 'Winners of officially administered ChombuTar or joint competitions.' },
  { key: 'engagement_excellence', label: 'Engagement Excellence', description: 'Sustained excellence verified against published award rules (independent of raw ratings).' },
  { key: 'rising_stars', label: 'Rising Stars', description: 'High-trajectory emerging talents meeting published growth criteria.' },
  { key: 'special_honours', label: 'Special Honours', description: 'Extraordinary contributions approved under formal Special Honours governance.' },
])
export const HALL_OF_FAME_CATEGORY_KEYS = new Set(HALL_OF_FAME_CATEGORIES.map((c) => c.key))

// Part IX §35.2 — Independent Appeals Review Unit decisions
export const APPEAL_DECISIONS = Object.freeze([
  { key: 'uphold', label: 'Uphold decision' },
  { key: 'overturn', label: 'Overturn decision' },
  { key: 'reduce_sanction', label: 'Reduce sanction' },
  { key: 'withdraw_sanction', label: 'Withdraw sanction' },
  { key: 'restore_award', label: 'Restore suspended or revoked award' },
  { key: 'fresh_investigation', label: 'Order a fresh investigation' },
])
export const APPEAL_DECISION_KEYS = new Set(APPEAL_DECISIONS.map((d) => d.key))

// Part XII §43 — Default pending/configurable placeholders (clearly labelled)
export const RESERVED_DECISION_DEFAULTS = Object.freeze({
  odpPricingApproved: false,
  paidMatchingPricingApproved: false,
  quietHoursDefaultStart: '22:00',
  quietHoursDefaultEnd: '07:00',
  retentionDaysRecommendations: 180,
  retentionDaysAuditLogs: 1825,
  appealFilingWindowNote: 'Configurable pending final governance policy.',
})
