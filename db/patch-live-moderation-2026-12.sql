BEGIN;

ALTER TABLE associate_links
  ADD COLUMN IF NOT EXISTS blocked_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS live_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_id UUID NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
  reported_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('harassment', 'spam', 'unsafe_content', 'scam', 'impersonation', 'other')),
  details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'dismissed')),
  moderation_action_id UUID,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  UNIQUE (stream_id, reporter_id)
);

CREATE INDEX IF NOT EXISTS idx_live_reports_status_created
  ON live_reports (status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_live_reports_reported_user
  ON live_reports (reported_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS live_moderation_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id UUID REFERENCES live_reports(id) ON DELETE SET NULL,
  strike_level SMALLINT NOT NULL CHECK (strike_level BETWEEN 1 AND 3),
  action_type TEXT NOT NULL CHECK (action_type IN ('warning', 'inquire_24h', 'live_7d')),
  restriction_scope TEXT NOT NULL CHECK (restriction_scope IN ('none', 'inquire', 'live')),
  restriction_until TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'overturned')),
  reason TEXT NOT NULL DEFAULT '' CHECK (char_length(reason) <= 1000),
  admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lifted_at TIMESTAMPTZ,
  lifted_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_live_moderation_actions_user
  ON live_moderation_actions (user_id, status, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'live_reports_moderation_action_fk'
  ) THEN
    ALTER TABLE live_reports
      ADD CONSTRAINT live_reports_moderation_action_fk
      FOREIGN KEY (moderation_action_id)
      REFERENCES live_moderation_actions(id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS live_moderation_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  moderation_action_id UUID NOT NULL REFERENCES live_moderation_actions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  explanation TEXT NOT NULL CHECK (char_length(explanation) BETWEEN 15 AND 1000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '48 hours'),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT,
  UNIQUE (moderation_action_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_live_moderation_appeals_queue
  ON live_moderation_appeals (status, due_at ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_live_moderation_appeals_user
  ON live_moderation_appeals (user_id, created_at DESC);

COMMIT;
