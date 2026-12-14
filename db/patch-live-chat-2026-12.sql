-- Real-time Live broadcast stream chat messages.
-- Safe to run multiple times.
BEGIN;

CREATE TABLE IF NOT EXISTS live_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_id UUID NOT NULL REFERENCES live_streams(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 300),
  client_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_live_chat_messages_stream_created
  ON live_chat_messages(stream_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_live_chat_messages_client_dedup
  ON live_chat_messages(stream_id, sender_id, client_id)
  WHERE client_id IS NOT NULL;

COMMIT;
