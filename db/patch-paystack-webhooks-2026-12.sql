BEGIN;

CREATE TABLE IF NOT EXISTS paystack_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key TEXT NOT NULL UNIQUE,
  paystack_event_id TEXT,
  event_type TEXT NOT NULL,
  reference TEXT,
  payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'processed', 'ignored', 'rejected', 'failed')),
  attempts INT NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  last_error TEXT,
  wallet_transaction_id UUID REFERENCES wallet_transactions(id) ON DELETE SET NULL,
  escrow_id UUID REFERENCES escrows(id) ON DELETE SET NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_paystack_webhook_events_ref
  ON paystack_webhook_events (reference, event_type)
  WHERE reference IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_paystack_webhook_events_status
  ON paystack_webhook_events (status, last_seen_at DESC);

COMMIT;
