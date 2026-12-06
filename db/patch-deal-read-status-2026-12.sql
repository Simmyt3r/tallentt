BEGIN;
CREATE TABLE IF NOT EXISTS deal_read_states (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  deal_kind TEXT NOT NULL CHECK (deal_kind IN ('escrow', 'application')),
  deal_id UUID NOT NULL,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, deal_kind, deal_id)
);
CREATE INDEX IF NOT EXISTS idx_deal_read_states_user ON deal_read_states (user_id, last_read_at DESC);
COMMIT;
