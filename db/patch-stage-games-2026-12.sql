-- Task 13 Game Challenge: Chess & Draughts active, Ludo/Word Games/Ayo scoped,
-- authoritative results, tie handling, disconnect grace/forfeit, and verified
-- commercial/provider licensing gate before enabling third-party games.
BEGIN;

CREATE TABLE IF NOT EXISTS stage_game_catalog (
  game_code TEXT PRIMARY KEY CHECK (game_code ~ '^[a-z0-9_:-]{2,64}$'),
  display_name TEXT NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 80),
  scope_stage TEXT NOT NULL CHECK (scope_stage IN ('active_phase1','structured_phase2','third_party')),
  is_first_party BOOLEAN NOT NULL DEFAULT FALSE,
  is_skill_based BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_skill_based = TRUE),
  provider_name TEXT,
  license_status TEXT NOT NULL DEFAULT 'not_applicable'
    CHECK (license_status IN ('not_applicable','pending_verification','verified','revoked')),
  license_reference TEXT,
  license_terms_hash TEXT,
  license_verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  license_verified_at TIMESTAMPTZ,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  spec_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    enabled = FALSE
    OR (scope_stage = 'active_phase1' AND is_first_party = TRUE)
    OR (
      license_status = 'verified'
      AND license_verified_by IS NOT NULL
      AND license_verified_at IS NOT NULL
      AND provider_name IS NOT NULL
      AND license_reference IS NOT NULL
    )
  )
);

INSERT INTO stage_game_catalog
  (game_code, display_name, scope_stage, is_first_party, is_skill_based, license_status, enabled, spec_metadata)
VALUES
  ('chess', 'Chess', 'active_phase1', TRUE, TRUE, 'not_applicable', TRUE,
   '{"players":2,"board":"8x8","tie_rules":["stalemate","insufficient_material","fifty_move_rule","threefold_repetition","mutual_agreement"],"disconnect_grace_seconds":60}'::jsonb),
  ('draughts', 'Draughts (Checkers)', 'active_phase1', TRUE, TRUE, 'not_applicable', TRUE,
   '{"players":2,"board":"8x8","mandatory_capture":true,"tie_rules":["no_progress","mutual_agreement"],"disconnect_grace_seconds":60}'::jsonb),
  ('ludo', 'Ludo (Structured Scope)', 'structured_phase2', TRUE, TRUE, 'not_applicable', FALSE,
   '{"players":"2-4","board":"cross_track_52","status":"scoped_not_yet_enabled","requires_phase2_activation":true}'::jsonb),
  ('word_games', 'Word Games (Structured Scope)', 'structured_phase2', TRUE, TRUE, 'not_applicable', FALSE,
   '{"players":2,"dictionary":"verified_lexicon","status":"scoped_not_yet_enabled","requires_phase2_activation":true}'::jsonb),
  ('ayo', 'Ayo (Oware Structured Scope)', 'structured_phase2', TRUE, TRUE, 'not_applicable', FALSE,
   '{"players":2,"pits":12,"initial_seeds":48,"status":"scoped_not_yet_enabled","requires_phase2_activation":true}'::jsonb)
ON CONFLICT (game_code) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  scope_stage = EXCLUDED.scope_stage,
  spec_metadata = EXCLUDED.spec_metadata;

CREATE TABLE IF NOT EXISTS stage_game_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID REFERENCES stage_competitions(id) ON DELETE SET NULL,
  game_code TEXT NOT NULL REFERENCES stage_game_catalog(game_code) ON DELETE RESTRICT,
  creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  white_player_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  black_player_id UUID REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting','active','completed','draw','forfeited','cancelled')),
  state_json JSONB NOT NULL,
  turn_color TEXT NOT NULL DEFAULT 'w' CHECK (turn_color IN ('w','b')),
  move_count INT NOT NULL DEFAULT 0 CHECK (move_count >= 0),
  winner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  result_reason TEXT CHECK (result_reason IN (
    'checkmate','elimination','no_moves','resignation','disconnect_forfeit',
    'stalemate','insufficient_material','fifty_move_rule','threefold_repetition',
    'mutual_agreement','no_progress','cancelled'
  )),
  draw_offered_by UUID REFERENCES users(id) ON DELETE SET NULL,
  disconnect_grace_seconds INT NOT NULL DEFAULT 60 CHECK (disconnect_grace_seconds BETWEEN 15 AND 300),
  white_last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  black_last_seen_at TIMESTAMPTZ,
  disconnected_player_id UUID REFERENCES users(id) ON DELETE SET NULL,
  disconnect_deadline_at TIMESTAMPTZ,
  public_chat_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK (public_chat_enabled = FALSE),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  CHECK (black_player_id IS NULL OR black_player_id <> white_player_id)
);
CREATE INDEX IF NOT EXISTS idx_stage_game_matches_status
  ON stage_game_matches(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stage_game_matches_players
  ON stage_game_matches(white_player_id, black_player_id);

CREATE TABLE IF NOT EXISTS stage_game_moves (
  id BIGSERIAL PRIMARY KEY,
  match_id UUID NOT NULL REFERENCES stage_game_matches(id) ON DELETE CASCADE,
  move_number INT NOT NULL CHECK (move_number > 0),
  player_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  move_notation TEXT NOT NULL CHECK (char_length(btrim(move_notation)) BETWEEN 2 AND 32),
  move_payload JSONB NOT NULL,
  board_snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, move_number)
);
CREATE INDEX IF NOT EXISTS idx_stage_game_moves_match
  ON stage_game_moves(match_id, move_number ASC);

COMMIT;
