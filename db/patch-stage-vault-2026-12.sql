-- Task 14: Lifetime Work Pass achievements, permanent award metadata,
-- private-by-control 3D My Vault room, and Hall of Fame ranking with 90-day inactivity pruning.
BEGIN;

CREATE TABLE IF NOT EXISTS work_pass_achievements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_code TEXT NOT NULL CHECK (char_length(btrim(achievement_code)) BETWEEN 2 AND 64),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  category TEXT NOT NULL CHECK (category IN ('stage_physical','stage_live','game_challenge','work_pass','sponsored_stage')),
  tier TEXT NOT NULL DEFAULT 'Gold' CHECK (tier IN ('Bronze','Silver','Gold','Diamond')),
  points INT NOT NULL DEFAULT 100 CHECK (points > 0),
  award_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_type TEXT NOT NULL CHECK (char_length(btrim(source_type)) BETWEEN 2 AND 48),
  source_id UUID,
  is_permanent BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_permanent = TRUE),
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, achievement_code, source_id)
);
CREATE INDEX IF NOT EXISTS idx_work_pass_achievements_user
  ON work_pass_achievements(user_id, awarded_at DESC);

CREATE OR REPLACE FUNCTION lock_permanent_achievement_metadata()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.is_permanent = TRUE THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.achievement_code IS DISTINCT FROM OLD.achievement_code
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.tier IS DISTINCT FROM OLD.tier
       OR NEW.points IS DISTINCT FROM OLD.points
       OR NEW.award_metadata IS DISTINCT FROM OLD.award_metadata
       OR NEW.source_type IS DISTINCT FROM OLD.source_type
       OR NEW.source_id IS DISTINCT FROM OLD.source_id
       OR NEW.awarded_at IS DISTINCT FROM OLD.awarded_at THEN
      RAISE EXCEPTION 'Permanent Work Pass achievement metadata is immutable';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lock_permanent_achievement_metadata ON work_pass_achievements;
CREATE TRIGGER trg_lock_permanent_achievement_metadata
  BEFORE UPDATE ON work_pass_achievements
  FOR EACH ROW EXECUTE FUNCTION lock_permanent_achievement_metadata();

CREATE TABLE IF NOT EXISTS vault_privacy_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','associates','public')),
  allow_3d_inspection BOOLEAN NOT NULL DEFAULT TRUE,
  show_on_hall_of_fame BOOLEAN NOT NULL DEFAULT TRUE,
  room_theme TEXT NOT NULL DEFAULT 'obsidian' CHECK (room_theme IN ('obsidian','ivory','cobalt')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hall_of_fame_participants (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_points INT NOT NULL DEFAULT 0 CHECK (total_points >= 0),
  wins_count INT NOT NULL DEFAULT 0 CHECK (wins_count >= 0),
  matches_count INT NOT NULL DEFAULT 0 CHECK (matches_count >= 0),
  achievements_count INT NOT NULL DEFAULT 0 CHECK (achievements_count >= 0),
  last_stage_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  in_hall_of_fame BOOLEAN NOT NULL DEFAULT TRUE,
  removed_reason TEXT,
  removed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hall_of_fame_active_rank
  ON hall_of_fame_participants(in_hall_of_fame, total_points DESC, wins_count DESC, last_stage_activity_at DESC);

COMMIT;
