-- Task 15: Sponsored Challenges (20% platform, 24% onlookers, 56% participant pool),
-- multi-participant split disclosure + acceptance before start, and configurable
-- onlooker & walkover allocation policies blocked pending owner approval.
BEGIN;

DO $$
DECLARE type_expression TEXT;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO type_expression FROM pg_constraint
    WHERE conrelid = 'wallet_transactions'::regclass AND conname = 'wallet_transactions_type_check';
  IF type_expression IS NULL THEN RAISE EXCEPTION 'Wallet transaction validation is missing.'; END IF;
  IF position('sponsor_fund' IN type_expression) = 0
     OR position('sponsor_payout' IN type_expression) = 0
     OR position('sponsor_refund' IN type_expression) = 0 THEN
    ALTER TABLE wallet_transactions DROP CONSTRAINT wallet_transactions_type_check;
    EXECUTE format(
      'ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_type_check CHECK ((%s) OR type IN (''sponsor_fund'',''sponsor_payout'',''sponsor_refund''))',
      type_expression
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS stage_sponsor_policy_config (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  onlooker_allocation_rule TEXT NOT NULL DEFAULT 'unresolved_pending_owner'
    CHECK (onlooker_allocation_rule IN (
      'unresolved_pending_owner','equal_verified_viewers','weighted_engagement','platform_reserve'
    )),
  onlooker_approval_status TEXT NOT NULL DEFAULT 'pending_owner_approval'
    CHECK (onlooker_approval_status IN ('pending_owner_approval','owner_approved','rejected')),
  onlooker_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  onlooker_approved_at TIMESTAMPTZ,
  walkover_allocation_rule TEXT NOT NULL DEFAULT 'unresolved_pending_owner'
    CHECK (walkover_allocation_rule IN (
      'unresolved_pending_owner','award_advancing_participant','refund_sponsor_participant_pool','platform_hold'
    )),
  walkover_approval_status TEXT NOT NULL DEFAULT 'pending_owner_approval'
    CHECK (walkover_approval_status IN ('pending_owner_approval','owner_approved','rejected')),
  walkover_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  walkover_approved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO stage_sponsor_policy_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS stage_sponsored_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID UNIQUE REFERENCES stage_competitions(id) ON DELETE CASCADE,
  game_match_id UUID UNIQUE REFERENCES stage_game_matches(id) ON DELETE CASCADE,
  sponsor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_mode TEXT NOT NULL CHECK (challenge_mode IN ('one_v_one','multi_participant')),
  total_pool_naira BIGINT NOT NULL CHECK (total_pool_naira >= 500),
  platform_share_naira BIGINT NOT NULL CHECK (platform_share_naira > 0),
  onlooker_pool_naira BIGINT NOT NULL CHECK (onlooker_pool_naira > 0),
  participant_pool_naira BIGINT NOT NULL CHECK (participant_pool_naira > 0),
  split_disclosure JSONB NOT NULL,
  disclosure_hash TEXT NOT NULL,
  participant_split_plan JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'disclosed'
    CHECK (status IN ('disclosed','active','settled','blocked_pending_approval','cancelled')),
  platform_settled BOOLEAN NOT NULL DEFAULT FALSE,
  participant_settled BOOLEAN NOT NULL DEFAULT FALSE,
  onlooker_settled BOOLEAN NOT NULL DEFAULT FALSE,
  blocked_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ,
  CHECK ((competition_id IS NOT NULL AND game_match_id IS NULL) OR (competition_id IS NULL AND game_match_id IS NOT NULL)),
  CHECK (platform_share_naira + onlooker_pool_naira + participant_pool_naira = total_pool_naira)
);

CREATE TABLE IF NOT EXISTS stage_sponsored_acceptances (
  sponsored_id UUID NOT NULL REFERENCES stage_sponsored_challenges(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  accepted_disclosure_hash TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (sponsored_id, participant_id)
);

CREATE TABLE IF NOT EXISTS stage_sponsored_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sponsored_id UUID NOT NULL REFERENCES stage_sponsored_challenges(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL CHECK (bucket IN ('platform','onlooker','participant')),
  recipient_id UUID REFERENCES users(id) ON DELETE SET NULL,
  amount_naira BIGINT NOT NULL CHECK (amount_naira >= 0),
  status TEXT NOT NULL CHECK (status IN ('accounted','released','held_pending_owner_approval','refunded')),
  reference TEXT UNIQUE NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stage_sponsored_ledger_chall
  ON stage_sponsored_ledger(sponsored_id, created_at ASC);

COMMIT;
