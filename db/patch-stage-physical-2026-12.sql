-- Task 12 Physical Stage: invitations, multi-camera support, participant focus,
-- 3 eligible judges or admin oversight, 70% judge + 30% verified viewer scoring.
-- Deliberately NO public chat.
BEGIN;

ALTER TABLE stage_competitions ADD COLUMN IF NOT EXISTS stage_type TEXT NOT NULL DEFAULT 'live';
ALTER TABLE stage_competitions DROP CONSTRAINT IF EXISTS stage_competitions_stage_type_check;
ALTER TABLE stage_competitions ADD CONSTRAINT stage_competitions_stage_type_check
  CHECK (stage_type IN ('live','physical'));

ALTER TABLE stage_competitions ADD COLUMN IF NOT EXISTS invite_only BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE stage_competitions ADD COLUMN IF NOT EXISTS admin_oversight BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE stage_competitions ADD COLUMN IF NOT EXISTS admin_oversight_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE stage_competitions ADD COLUMN IF NOT EXISTS admin_oversight_at TIMESTAMPTZ;
ALTER TABLE stage_competitions ADD COLUMN IF NOT EXISTS focused_talent_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE stage_competitions ADD COLUMN IF NOT EXISTS focused_camera_id UUID;
ALTER TABLE stage_competitions ADD COLUMN IF NOT EXISTS focused_updated_at TIMESTAMPTZ;

ALTER TABLE stage_competition_votes ADD COLUMN IF NOT EXISTS is_verified_viewer BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS stage_competition_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES stage_competitions(id) ON DELETE CASCADE,
  invitee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_role TEXT NOT NULL CHECK (invite_role IN ('entrant','judge')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','revoked')),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (competition_id, invitee_id, invite_role)
);
CREATE INDEX IF NOT EXISTS idx_stage_comp_invitations_invitee
  ON stage_competition_invitations(invitee_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS stage_camera_feeds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES stage_competitions(id) ON DELETE CASCADE,
  talent_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stream_id UUID REFERENCES live_streams(id) ON DELETE SET NULL,
  camera_label TEXT NOT NULL CHECK (char_length(btrim(camera_label)) BETWEEN 2 AND 80),
  camera_angle TEXT NOT NULL DEFAULT 'main'
    CHECK (camera_angle IN ('main','wide','closeup','overhead','instrument','backstage')),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (competition_id, talent_id)
    REFERENCES stage_competition_entrants(competition_id, talent_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_stage_camera_feeds_comp
  ON stage_camera_feeds(competition_id, talent_id, created_at ASC);

CREATE TABLE IF NOT EXISTS stage_competition_judges (
  competition_id UUID NOT NULL REFERENCES stage_competitions(id) ON DELETE CASCADE,
  judge_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  appointed_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (competition_id, judge_id)
);
CREATE INDEX IF NOT EXISTS idx_stage_comp_judges_active
  ON stage_competition_judges(competition_id, status);

CREATE TABLE IF NOT EXISTS stage_judge_scores (
  competition_id UUID NOT NULL REFERENCES stage_competitions(id) ON DELETE CASCADE,
  judge_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  talent_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score INT NOT NULL CHECK (score BETWEEN 0 AND 100),
  criteria_note TEXT NOT NULL DEFAULT '' CHECK (char_length(criteria_note) <= 300),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (competition_id, judge_id, talent_id),
  FOREIGN KEY (competition_id, judge_id)
    REFERENCES stage_competition_judges(competition_id, judge_id) ON DELETE CASCADE,
  FOREIGN KEY (competition_id, talent_id)
    REFERENCES stage_competition_entrants(competition_id, talent_id) ON DELETE CASCADE,
  CHECK (judge_id <> talent_id)
);
CREATE INDEX IF NOT EXISTS idx_stage_judge_scores_comp
  ON stage_judge_scores(competition_id, talent_id);

COMMIT;
