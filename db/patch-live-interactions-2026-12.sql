-- Live StageRoom private interactions: private share counts, private emoji reactions,
-- and 1-to-1 private Inquire messages (no public chat).
-- Safe to run multiple times.
BEGIN;

CREATE TABLE IF NOT EXISTS live_stream_shares (
  stream_id UUID NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shared_on DATE NOT NULL DEFAULT ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date),
  method TEXT NOT NULL CHECK (method IN ('native', 'link')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (stream_id, user_id, shared_on)
);
CREATE INDEX IF NOT EXISTS idx_live_stream_shares_stream ON live_stream_shares(stream_id);

CREATE TABLE IF NOT EXISTS live_private_emojis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_id UUID NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  talent_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 16),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (sender_id <> talent_id)
);
CREATE INDEX IF NOT EXISTS idx_live_private_emojis_stream_talent ON live_private_emojis(stream_id, talent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_private_emojis_stream_sender ON live_private_emojis(stream_id, sender_id, created_at DESC);

CREATE TABLE IF NOT EXISTS live_private_inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_id UUID NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  talent_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  quick_question_id TEXT,
  session_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  reply_body TEXT CHECK (reply_body IS NULL OR char_length(btrim(reply_body)) BETWEEN 1 AND 500),
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (sender_id <> talent_id)
);
CREATE INDEX IF NOT EXISTS idx_live_private_inquiries_stream_created ON live_private_inquiries(stream_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_private_inquiries_stream_sender ON live_private_inquiries(stream_id, sender_id, created_at DESC);

COMMIT;
