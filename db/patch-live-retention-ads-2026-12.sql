-- Task 11: Live 7-day replay retention, external storage export, permanent <=60s Bento clips,
-- and Live session advertising (max 1 <=15s ad per session, skippable after 5s, rotation, temporary removal).
BEGIN;

ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS replay_url TEXT;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS replay_expires_at TIMESTAMPTZ;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS replay_purged_at TIMESTAMPTZ;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS external_export_url TEXT;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS external_export_public_id TEXT;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS external_export_provider TEXT;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS external_exported_at TIMESTAMPTZ;

ALTER TABLE live_streams DROP CONSTRAINT IF EXISTS live_streams_external_export_provider_check;
ALTER TABLE live_streams ADD CONSTRAINT live_streams_external_export_provider_check
  CHECK (external_export_provider IS NULL OR external_export_provider IN ('cloudinary', 'external_storage'));

UPDATE live_streams
SET replay_expires_at = ended_at + INTERVAL '7 days'
WHERE status = 'ended'
  AND ended_at IS NOT NULL
  AND replay_expires_at IS NULL
  AND replay_purged_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_live_streams_replay_cleanup
  ON live_streams (replay_expires_at)
  WHERE status = 'ended' AND replay_purged_at IS NULL AND replay_expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS live_stream_export_permits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stream_id UUID REFERENCES live_streams(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('replay', 'bento_clip', 'export')),
  public_id TEXT NOT NULL UNIQUE,
  resource_type TEXT NOT NULL DEFAULT 'video' CHECK (resource_type = 'video'),
  declared_mime TEXT NOT NULL,
  declared_bytes INTEGER NOT NULL CHECK (declared_bytes > 0 AND declared_bytes <= 104857600),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '1 hour'),
  claimed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_live_export_permits_user
  ON live_stream_export_permits (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS live_bento_clips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_id UUID REFERENCES live_streams(id) ON DELETE SET NULL,
  talent_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hat_id UUID REFERENCES hats(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  clip_url TEXT NOT NULL CHECK (char_length(btrim(clip_url)) BETWEEN 10 AND 2048),
  public_id TEXT,
  start_seconds INTEGER NOT NULL DEFAULT 0 CHECK (start_seconds >= 0),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0 AND duration_seconds <= 60),
  source_stream_title TEXT,
  is_permanent BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_live_bento_clips_talent
  ON live_bento_clips (talent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_bento_clips_hat
  ON live_bento_clips (hat_id, created_at DESC)
  WHERE hat_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_live_bento_clips_stream
  ON live_bento_clips (stream_id, created_at DESC)
  WHERE stream_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS live_ad_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID,
  creative_id UUID,
  sponsor_name TEXT NOT NULL CHECK (char_length(btrim(sponsor_name)) BETWEEN 2 AND 180),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 180),
  media_type TEXT NOT NULL DEFAULT 'video' CHECK (media_type IN ('video', 'image')),
  media_url TEXT NOT NULL CHECK (char_length(btrim(media_url)) BETWEEN 10 AND 2048),
  caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 300),
  click_url TEXT,
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 1 AND duration_seconds <= 15),
  skip_after_seconds INTEGER NOT NULL DEFAULT 5 CHECK (skip_after_seconds = 5),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  temporarily_removed BOOLEAN NOT NULL DEFAULT FALSE,
  removed_reason TEXT,
  removed_at TIMESTAMPTZ,
  removed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  serve_count INTEGER NOT NULL DEFAULT 0 CHECK (serve_count >= 0),
  last_served_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((temporarily_removed = TRUE AND removed_at IS NOT NULL)
      OR (temporarily_removed = FALSE AND removed_at IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_live_ad_units_rotation
  ON live_ad_units (last_served_at ASC NULLS FIRST, serve_count ASC, created_at ASC, id ASC)
  WHERE active = TRUE AND temporarily_removed = FALSE;

CREATE TABLE IF NOT EXISTS live_session_ad_impressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_id UUID NOT NULL UNIQUE REFERENCES live_streams(id) ON DELETE CASCADE,
  ad_unit_id UUID NOT NULL REFERENCES live_ad_units(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS live_session_ad_views (
  stream_id UUID NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
  viewer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ad_unit_id UUID NOT NULL REFERENCES live_ad_units(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  skipped_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (stream_id, viewer_id)
);

CREATE INDEX IF NOT EXISTS idx_live_session_ad_views_unit
  ON live_session_ad_views (ad_unit_id, started_at DESC);

COMMIT;
