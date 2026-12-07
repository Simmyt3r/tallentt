-- Live monetization: qualified Live Discovery (>30s) & Live Book (5% + 0.5%) attribution.
-- Safe to apply regardless of whether Orbit Verified/Explorer patches were already applied.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.live_streams') IS NOT NULL THEN
    ALTER TABLE escrows
      ADD COLUMN IF NOT EXISTS source_stream_id UUID REFERENCES live_streams(id) ON DELETE SET NULL;
  END IF;

  IF to_regclass('public.orbit_discovery_sessions') IS NOT NULL THEN
    ALTER TABLE orbit_discovery_sessions
      ALTER COLUMN hat_id DROP NOT NULL;

    IF to_regclass('public.live_streams') IS NOT NULL THEN
      ALTER TABLE orbit_discovery_sessions
        ADD COLUMN IF NOT EXISTS stream_id UUID REFERENCES live_streams(id) ON DELETE CASCADE;
    END IF;

    ALTER TABLE orbit_discovery_sessions
      ADD COLUMN IF NOT EXISTS source_surface TEXT NOT NULL DEFAULT 'hat';

    ALTER TABLE orbit_discovery_sessions
      DROP CONSTRAINT IF EXISTS orbit_discovery_sessions_source_surface_check;
    ALTER TABLE orbit_discovery_sessions
      ADD CONSTRAINT orbit_discovery_sessions_source_surface_check
      CHECK (source_surface IN ('hat', 'live'));

    ALTER TABLE orbit_discovery_sessions
      DROP CONSTRAINT IF EXISTS orbit_discovery_sessions_target_check;
    ALTER TABLE orbit_discovery_sessions
      ADD CONSTRAINT orbit_discovery_sessions_target_check
      CHECK (hat_id IS NOT NULL OR stream_id IS NOT NULL);

    ALTER TABLE orbit_discovery_sessions
      DROP CONSTRAINT IF EXISTS orbit_discovery_sessions_proof_kind_check;
    ALTER TABLE orbit_discovery_sessions
      ADD CONSTRAINT orbit_discovery_sessions_proof_kind_check
      CHECK (proof_kind IN ('hat_like', 'keepup', 'second_hat', 'save', 'share', 'second_media', 'live_watch_30s'));

    CREATE INDEX IF NOT EXISTS orbit_discovery_stream_actor
      ON orbit_discovery_sessions(viewer_id, stream_id, state)
      WHERE stream_id IS NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_escrows_source_stream
  ON escrows(source_stream_id)
  WHERE source_stream_id IS NOT NULL;

COMMIT;
