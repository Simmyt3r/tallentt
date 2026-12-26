-- ChombuTar Second Brainstorming Consolidated Specification (25 Dec 2026)
-- Stages 1–5 unified, idempotent, non-duplicative schema extension.
BEGIN;

-- ============================================================
-- STAGE 0: Version-controlled configurable governance rules
-- ============================================================
CREATE TABLE IF NOT EXISTS ecosystem_config_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  config_domain TEXT NOT NULL CHECK (config_domain IN (
    'rating_criteria', 'rating_thresholds', 'match_thresholds',
    'match_weights', 'notification_defaults', 'hof_award_rules',
    'odp_pricing', 'paid_matching_tiers', 'retention_policy'
  )),
  version_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'superseded', 'pending_approval')),
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  UNIQUE (config_domain, version_number)
);

-- ============================================================
-- STAGE 1: Verified multi-roles, external organisers & EOMS
-- ============================================================
CREATE TABLE IF NOT EXISTS user_verified_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_type TEXT NOT NULL CHECK (role_type IN ('talent', 'employer', 'business_owner', 'investor', 'organiser')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'suspended', 'revoked')),
  evidence_note TEXT,
  verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, role_type)
);

CREATE TABLE IF NOT EXISTS external_organiser_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organisation_name TEXT NOT NULL,
  organisation_type TEXT NOT NULL DEFAULT 'organisation',
  contact_email TEXT,
  website TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'restricted', 'suspended')),
  can_issue_chombutar_recognition BOOLEAN NOT NULL DEFAULT FALSE,
  oversight_notes TEXT,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- STAGE 2: Engagement programmes (created before EOMS FK)
-- ============================================================
CREATE TABLE IF NOT EXISTS engagement_programmes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  engagement_type TEXT NOT NULL DEFAULT 'post_challenge',
  ownership_model TEXT NOT NULL CHECK (ownership_model IN ('chombutar_owned', 'jointly_organised', 'partner_led')),
  initiation_channel TEXT NOT NULL DEFAULT 'chombutar' CHECK (initiation_channel IN ('subscriber_client', 'chombutar', 'hybrid')),
  involvement_level TEXT CHECK (involvement_level IS NULL OR involvement_level IN (
    'facilitator', 'administrator', 'transaction_facilitator', 'organiser', 'strategic_partner'
  )),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'open_for_registration', 'confirmed', 'cancelled', 'completed')),
  organiser_account_id UUID REFERENCES external_organiser_accounts(id) ON DELETE SET NULL,
  lead_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  partner_parties JSONB NOT NULL DEFAULT '[]'::jsonb,
  branding_arrangements JSONB NOT NULL DEFAULT '{}'::jsonb,
  recognition_responsibilities JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_paid BOOLEAN NOT NULL DEFAULT FALSE,
  fee_amount_kobo BIGINT NOT NULL DEFAULT 0,
  fee_currency TEXT NOT NULL DEFAULT 'NGN',
  pricing_disclosure TEXT NOT NULL DEFAULT '',
  funding_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  capacity_limit INTEGER,
  geographic_scope TEXT NOT NULL DEFAULT 'national' CHECK (geographic_scope IN (
    'city_local', 'regional_state', 'national', 'multinational', 'continental', 'global_online'
  )),
  country TEXT,
  region_state TEXT,
  city TEXT,
  delivery_mode TEXT NOT NULL DEFAULT 'virtual' CHECK (delivery_mode IN ('physical', 'virtual', 'hybrid')),
  time_zone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  registration_opens_at TIMESTAMPTZ,
  application_deadline TIMESTAMPTZ,
  screening_starts_at TIMESTAMPTZ,
  audition_at TIMESTAMPTZ,
  selection_starts_at TIMESTAMPTZ,
  preparation_starts_at TIMESTAMPTZ,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  award_date TIMESTAMPTZ,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  recurrence_rule JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organiser_programme_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organiser_account_id UUID NOT NULL REFERENCES external_organiser_accounts(id) ON DELETE CASCADE,
  programme_id UUID NOT NULL REFERENCES engagement_programmes(id) ON DELETE CASCADE,
  permission_domain TEXT NOT NULL CHECK (permission_domain IN (
    'opportunity_publish', 'participant_management', 'screening_selection',
    'negotiation_agreement', 'financial_escrow', 'judging_assessment',
    'completion_verification', 'rating_feedback', 'recognition_submission'
  )),
  granted BOOLEAN NOT NULL DEFAULT TRUE,
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organiser_account_id, programme_id, permission_domain)
);

CREATE TABLE IF NOT EXISTS programme_change_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_id UUID NOT NULL REFERENCES engagement_programmes(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL CHECK (change_type IN ('status_change', 'material_change', 'cancellation', 'reschedule', 'pricing_update')),
  previous_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL,
  refund_status TEXT CHECK (refund_status IS NULL OR refund_status IN ('not_applicable', 'pending_review', 'initiated', 'completed')),
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Single central Global Programmes & Events Calendar (Part II §8)
CREATE TABLE IF NOT EXISTS global_calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_id UUID REFERENCES engagement_programmes(id) ON DELETE SET NULL,
  listing_type TEXT NOT NULL CHECK (listing_type IN ('chombutar_owned', 'jointly_organised', 'partner_led', 'external_listing')),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'programme',
  engagement_type TEXT,
  niche TEXT,
  organiser_name TEXT NOT NULL DEFAULT 'ChombuTar',
  geographic_scope TEXT NOT NULL DEFAULT 'global_online' CHECK (geographic_scope IN (
    'city_local', 'regional_state', 'national', 'multinational', 'continental', 'global_online'
  )),
  country TEXT,
  location_label TEXT,
  delivery_mode TEXT NOT NULL DEFAULT 'virtual' CHECK (delivery_mode IN ('physical', 'virtual', 'hybrid')),
  time_zone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  registration_status TEXT NOT NULL DEFAULT 'open' CHECK (registration_status IN ('proposed', 'open', 'closed', 'confirmed', 'cancelled', 'completed')),
  registration_opens_at TIMESTAMPTZ,
  application_deadline TIMESTAMPTZ,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  award_date TIMESTAMPTZ,
  capacity_limit INTEGER,
  external_url TEXT,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  recurrence_rule JSONB,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_global_calendar_starts ON global_calendar_events (starts_at, geographic_scope, delivery_mode);

-- ============================================================
-- STAGE 1 (continued): EOMS 4 distinct authoritative record types
-- ============================================================
CREATE TABLE IF NOT EXISTS eoms_opportunities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  engagement_type TEXT NOT NULL CHECK (engagement_type IN (
    'paid_booking', 'collaboration', 'hire', 'sponsorship', 'volunteer_exposure',
    'post_challenge', 'mentor_coaching', 'audition_tryout', 'workshop_masterclass',
    'exhibition_showcase', 'investment_partnership'
  )),
  workflow_branch TEXT CHECK (workflow_branch IS NULL OR workflow_branch IN ('investment', 'partnership')),
  description TEXT NOT NULL DEFAULT '',
  objectives TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'published', 'applications_closed', 'under_review', 'selection_negotiation',
    'active', 'completed', 'cancelled', 'suspended', 'archived'
  )),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'restricted', 'invitation_only')),
  initiation_channel TEXT NOT NULL DEFAULT 'subscriber_client' CHECK (initiation_channel IN ('subscriber_client', 'chombutar', 'hybrid')),
  involvement_level TEXT CHECK (involvement_level IS NULL OR involvement_level IN (
    'facilitator', 'administrator', 'transaction_facilitator', 'organiser', 'strategic_partner'
  )),
  source_gateway TEXT NOT NULL DEFAULT 'bentofield' CHECK (source_gateway IN ('showroom', 'bentofield', 'hits_vibes', 'programme', 'eoms')),
  linked_hat_id UUID REFERENCES hats(id) ON DELETE SET NULL,
  programme_id UUID REFERENCES engagement_programmes(id) ON DELETE SET NULL,
  organiser_account_id UUID REFERENCES external_organiser_accounts(id) ON DELETE SET NULL,
  initiator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  initiator_role TEXT NOT NULL DEFAULT 'client',
  ownership_model TEXT,
  required_niches TEXT[] NOT NULL DEFAULT '{}',
  required_skills TEXT[] NOT NULL DEFAULT '{}',
  eligibility_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  restricted_group_ids TEXT[] NOT NULL DEFAULT '{}',
  geographic_scope TEXT NOT NULL DEFAULT 'national',
  location_label TEXT,
  country TEXT,
  delivery_mode TEXT NOT NULL DEFAULT 'hybrid' CHECK (delivery_mode IN ('physical', 'virtual', 'hybrid')),
  opens_at TIMESTAMPTZ,
  closes_at TIMESTAMPTZ,
  duration_label TEXT,
  schedule_summary TEXT,
  positions_total INTEGER NOT NULL DEFAULT 1,
  positions_filled INTEGER NOT NULL DEFAULT 0,
  financial_terms JSONB NOT NULL DEFAULT '{}'::jsonb,
  non_financial_benefits TEXT NOT NULL DEFAULT '',
  selection_criteria TEXT NOT NULL DEFAULT '',
  required_documents TEXT[] NOT NULL DEFAULT '{}',
  contact_arrangements TEXT NOT NULL DEFAULT '',
  applicable_rules TEXT NOT NULL DEFAULT '',
  type_specific_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  workflow_step_index INTEGER NOT NULL DEFAULT 0,
  is_sponsored BOOLEAN NOT NULL DEFAULT FALSE,
  sponsored_label TEXT,
  publish_scheduled_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  suspended_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_eoms_opp_status_type ON eoms_opportunities (status, engagement_type, visibility);
CREATE INDEX IF NOT EXISTS idx_eoms_opp_closes_at ON eoms_opportunities (closes_at) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS idx_eoms_opp_initiator ON eoms_opportunities (initiator_id, created_at DESC);

-- Record Type 2: Engagement Participation (many per opportunity)
CREATE TABLE IF NOT EXISTS eoms_participations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'saved' CHECK (status IN (
    'saved', 'interested', 'applied', 'invited', 'under_review', 'shortlisted',
    'negotiation', 'selected', 'not_selected', 'withdrawn', 'declined', 'expired'
  )),
  eligibility_status TEXT NOT NULL DEFAULT 'eligibility_not_confirmed' CHECK (eligibility_status IN (
    'eligible', 'eligibility_not_confirmed', 'not_eligible'
  )),
  role_label TEXT,
  cover_note TEXT,
  submission_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  invitation_terms JSONB,
  invitation_deadline TIMESTAMPTZ,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decision_note TEXT,
  applied_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  withdrawn_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_eoms_part_user ON eoms_participations (user_id, status, updated_at DESC);

-- Record Type 3: Engagement Agreement (links to existing escrows/employment agreements)
CREATE TABLE IF NOT EXISTS eoms_agreements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  participation_id UUID REFERENCES eoms_participations(id) ON DELETE SET NULL,
  escrow_id UUID REFERENCES escrows(id) ON DELETE SET NULL,
  parties JSONB NOT NULL DEFAULT '[]'::jsonb,
  terms_summary TEXT NOT NULL DEFAULT '',
  ip_ownership_terms JSONB NOT NULL DEFAULT '{}'::jsonb,
  financial_terms JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'accepted', 'active', 'completed', 'terminated', 'disputed')),
  accepted_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Record Type 4: Engagement Record (permanent historical record)
CREATE TABLE IF NOT EXISTS eoms_engagement_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE RESTRICT,
  participation_id UUID REFERENCES eoms_participations(id) ON DELETE SET NULL,
  agreement_id UUID REFERENCES eoms_agreements(id) ON DELETE SET NULL,
  engagement_type TEXT NOT NULL,
  workflow_branch TEXT,
  initiator_id UUID REFERENCES users(id) ON DELETE SET NULL,
  participant_id UUID REFERENCES users(id) ON DELETE SET NULL,
  outcome_status TEXT NOT NULL DEFAULT 'active' CHECK (outcome_status IN ('active', 'completed', 'partial', 'cancelled', 'disputed')),
  outcome_summary TEXT NOT NULL DEFAULT '',
  evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  payment_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  recognition_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  rating_window_closes_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Linked engagements (Audition -> Challenge -> Mentorship -> Sponsorship -> Paid Booking -> Investment)
CREATE TABLE IF NOT EXISTS eoms_linked_engagements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  target_opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  relationship_label TEXT NOT NULL DEFAULT 'led_to',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_opportunity_id, target_opportunity_id)
);

-- Material change & audit history (never silently overwritten)
CREATE TABLE IF NOT EXISTS eoms_change_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  is_material BOOLEAN NOT NULL DEFAULT FALSE,
  previous_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT,
  consent_required BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS eoms_opportunity_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('fraudulent', 'misleading', 'duplicate', 'discriminatory', 'exploitative', 'other')),
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'resolved', 'dismissed')),
  resolution_note TEXT,
  resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- ODP & Paid Matching Services (Part I §4–5; pricing strictly configurable)
CREATE TABLE IF NOT EXISTS odp_initiatives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  partner_organisation TEXT NOT NULL,
  initiative_type TEXT NOT NULL CHECK (initiative_type IN ('corporate_sourcing', 'sponsorship', 'strategic_partnership', 'sponsored_programme', 'institutional_contract', 'niche_opportunity')),
  status TEXT NOT NULL DEFAULT 'prospect' CHECK (status IN ('prospect', 'outreach', 'negotiating', 'contracted', 'converted', 'closed')),
  linked_programme_id UUID REFERENCES engagement_programmes(id) ON DELETE SET NULL,
  linked_opportunity_id UUID REFERENCES eoms_opportunities(id) ON DELETE SET NULL,
  scope_summary TEXT NOT NULL DEFAULT '',
  fee_model TEXT,
  fee_amount_kobo BIGINT,
  fee_disclosed BOOLEAN NOT NULL DEFAULT FALSE,
  paying_party TEXT,
  owner_admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS paid_matching_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service_level TEXT NOT NULL CHECK (service_level IN ('advanced_automated', 'curated_shortlist', 'human_assisted_sourcing', 'institutional_custom')),
  engagement_type TEXT NOT NULL,
  brief TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'scoped', 'quoted', 'accepted', 'in_progress', 'delivered', 'cancelled')),
  disclosed_fee_kobo BIGINT,
  fee_currency TEXT NOT NULL DEFAULT 'NGN',
  disclaimer_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  curated_shortlist JSONB NOT NULL DEFAULT '[]'::jsonb,
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- STAGE 3: 11-Type Weighted Reciprocal Engagement Ratings
-- ============================================================
CREATE TABLE IF NOT EXISTS engagement_ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  engagement_record_id UUID NOT NULL REFERENCES eoms_engagement_records(id) ON DELETE RESTRICT,
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE RESTRICT,
  engagement_type TEXT NOT NULL,
  role_direction TEXT NOT NULL,
  rater_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  criteria_version INTEGER NOT NULL DEFAULT 1,
  criteria_scores JSONB NOT NULL,
  overall_score NUMERIC(3,2) NOT NULL CHECK (overall_score >= 1 AND overall_score <= 5),
  comment TEXT NOT NULL DEFAULT '',
  window_closes_at TIMESTAMPTZ NOT NULL,
  is_revealed BOOLEAN NOT NULL DEFAULT FALSE,
  revealed_at TIMESTAMPTZ,
  moderation_status TEXT NOT NULL DEFAULT 'active' CHECK (moderation_status IN ('active', 'flagged', 'withheld_dispute', 'hidden_moderation')),
  moderation_reason TEXT,
  moderated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  anomaly_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (engagement_record_id, rater_id, role_direction)
);

CREATE INDEX IF NOT EXISTS idx_eng_ratings_subject ON engagement_ratings (subject_id, engagement_type, is_revealed, moderation_status);

CREATE TABLE IF NOT EXISTS engagement_rating_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rating_id UUID NOT NULL REFERENCES engagement_ratings(id) ON DELETE CASCADE,
  appellant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'under_review', 'upheld', 'modified', 'removed')),
  reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  written_decision TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- ============================================================
-- STAGE 4: ODMS (logical entities referencing authoritative records)
-- ============================================================
CREATE TABLE IF NOT EXISTS odms_matching_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  essential_requirements JSONB NOT NULL DEFAULT '{}'::jsonb,
  preferred_conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
  open_to_opportunities JSONB NOT NULL DEFAULT '{}'::jsonb,
  preferred_niches TEXT[] NOT NULL DEFAULT '{}',
  preferred_skills TEXT[] NOT NULL DEFAULT '{}',
  preferred_engagement_types TEXT[] NOT NULL DEFAULT '{}',
  geographic_scope TEXT NOT NULL DEFAULT 'national',
  preferred_location TEXT,
  delivery_modes TEXT[] NOT NULL DEFAULT ARRAY['physical','virtual','hybrid'],
  availability_status TEXT NOT NULL DEFAULT 'available',
  financial_min_kobo BIGINT,
  financial_max_kobo BIGINT,
  financial_currency TEXT NOT NULL DEFAULT 'NGN',
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  recommendations_paused BOOLEAN NOT NULL DEFAULT FALSE,
  notification_frequency TEXT NOT NULL DEFAULT 'daily_digest' CHECK (notification_frequency IN ('immediate', 'daily_digest', 'weekly_digest', 'off')),
  type_frequencies JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS odms_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  direction TEXT NOT NULL DEFAULT 'opportunity_to_talent' CHECK (direction IN (
    'opportunity_to_talent', 'talent_to_opportunity', 'client_to_talent', 'talent_to_client', 'participant_to_programme'
  )),
  section TEXT NOT NULL DEFAULT 'best_matches' CHECK (section IN (
    'best_matches', 'new_matches', 'adjacent_opportunities', 'discovery', 'invitations'
  )),
  eligibility_status TEXT NOT NULL CHECK (eligibility_status IN ('eligible', 'eligibility_not_confirmed', 'not_eligible')),
  match_category TEXT NOT NULL CHECK (match_category IN ('excellent', 'strong', 'relevant', 'limited')),
  internal_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  explanation JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_sponsored BOOLEAN NOT NULL DEFAULT FALSE,
  rule_version INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL DEFAULT 'generated' CHECK (state IN ('generated', 'delivered', 'viewed', 'interacted', 'dismissed', 'withdrawn')),
  viewed_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, opportunity_id, direction)
);

CREATE INDEX IF NOT EXISTS idx_odms_rec_user ON odms_recommendations (user_id, section, match_category, state);

CREATE TABLE IF NOT EXISTS odms_recommendation_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recommendation_id UUID REFERENCES odms_recommendations(id) ON DELETE SET NULL,
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN (
    'interested', 'not_interested', 'not_relevant', 'already_applied',
    'save_for_later', 'do_not_recommend_similar', 'complaint_inaccurate'
  )),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS odms_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  opportunity_id UUID REFERENCES eoms_opportunities(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  rule_version INTEGER,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS odms_cost_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (category IN ('database', 'storage', 'ai_processing', 'notifications', 'matching_cycle', 'human_assisted')),
  units NUMERIC(12,4) NOT NULL DEFAULT 1,
  estimated_cost_kobo NUMERIC(12,2) NOT NULL DEFAULT 0,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Unified Notification Preferences & Deadline Reminders (Part VII §25)
CREATE TABLE IF NOT EXISTS user_notification_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  time_zone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  quiet_hours_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  quiet_hours_start TEXT NOT NULL DEFAULT '22:00',
  quiet_hours_end TEXT NOT NULL DEFAULT '07:00',
  channel_in_app BOOLEAN NOT NULL DEFAULT TRUE,
  channel_push BOOLEAN NOT NULL DEFAULT TRUE,
  channel_email BOOLEAN NOT NULL DEFAULT TRUE,
  channel_sms_critical_only BOOLEAN NOT NULL DEFAULT FALSE,
  categories JSONB NOT NULL DEFAULT '{"new_matches":"daily_digest","invitations":"immediate","application_updates":"immediate","deadline_alerts":"immediate","opportunity_changes":"immediate"}'::jsonb,
  deadline_offsets TEXT[] NOT NULL DEFAULT ARRAY['7d','3d','24h','final'],
  type_frequencies JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_deadline_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES eoms_opportunities(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  offset_key TEXT NOT NULL CHECK (offset_key IN ('7d', '3d', '24h', 'final')),
  channel TEXT NOT NULL DEFAULT 'in_app',
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id, user_id, offset_key)
);

-- ============================================================
-- STAGE 5: Recognition Provenance, 6-Category HoF & Independent Governance
-- ============================================================
DO $$
BEGIN
  IF to_regclass('work_pass_achievements') IS NOT NULL THEN
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS recognition_kind TEXT NOT NULL DEFAULT 'achievement';
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS initiator_name TEXT;
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS organiser_account_id UUID;
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS partner_institutions JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS assessors JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS issuers JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS evidence_summary TEXT;
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS hall_of_fame_category TEXT;
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS is_revoked BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE work_pass_achievements ADD COLUMN IF NOT EXISTS revoked_reason TEXT;
  END IF;
  -- Part IX §33.1: My Vault is OPEN BY DEFAULT; owner may set to Private.
  IF to_regclass('vault_privacy_settings') IS NOT NULL THEN
    ALTER TABLE vault_privacy_settings ALTER COLUMN visibility SET DEFAULT 'public';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS hall_of_fame_awards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN (
    'overall_top_talents', 'niche_champions', 'competition_champions',
    'engagement_excellence', 'rising_stars', 'special_honours'
  )),
  niche_label TEXT,
  title TEXT NOT NULL,
  period_label TEXT NOT NULL DEFAULT '2026',
  rule_version INTEGER NOT NULL DEFAULT 1,
  recognition_kind TEXT NOT NULL DEFAULT 'achievement' CHECK (recognition_kind IN (
    'attendance', 'completion', 'assessed_competence', 'achievement', 'institutional_recognition'
  )),
  evidence_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  provenance JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  second_reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hof_awards_category ON hall_of_fame_awards (category, status, awarded_at DESC);

CREATE TABLE IF NOT EXISTS governance_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_type TEXT NOT NULL CHECK (case_type IN ('serious_investigation', 'award_revocation', 'organiser_suspension', 'rating_manipulation', 'matching_complaint')),
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_award_id UUID REFERENCES hall_of_fame_awards(id) ON DELETE SET NULL,
  target_ref_id UUID,
  summary TEXT NOT NULL,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  investigator_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  initial_decision TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'awaiting_second_review', 'approved', 'rejected', 'appealed', 'closed')),
  second_reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  second_review_note TEXT,
  second_reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS governance_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID REFERENCES governance_cases(id) ON DELETE SET NULL,
  award_id UUID REFERENCES hall_of_fame_awards(id) ON DELETE SET NULL,
  appellant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grounds TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'assigned', 'decided')),
  panel_reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  conflict_of_interest_declared BOOLEAN NOT NULL DEFAULT FALSE,
  conflict_notes TEXT,
  decision TEXT CHECK (decision IS NULL OR decision IN (
    'uphold', 'overturn', 'reduce_sanction', 'withdraw_sanction', 'restore_award', 'fresh_investigation'
  )),
  written_reasons TEXT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS governance_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
