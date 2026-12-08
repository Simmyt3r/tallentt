-- Task 17: Attendance and Cancellation
-- Scheduled session attendance timestamps, page-open and camera checks,
-- 10-minute check-in window, no-show reports & admin review, max 1 reschedule,
-- 48-hour both-silent auto-cancellation, and policy-gated sponsor refunds/strikes.
BEGIN;

CREATE TABLE IF NOT EXISTS attendance_cancellation_policy_config (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  cancellation_fee_matrix JSONB NOT NULL DEFAULT '{}'::jsonb,
  cancellation_fee_matrix_status TEXT NOT NULL DEFAULT 'pending_resolution'
    CHECK (cancellation_fee_matrix_status IN ('pending_resolution','resolved')),
  single_attendee_silent_rule TEXT NOT NULL DEFAULT 'unresolved_pending_policy'
    CHECK (single_attendee_silent_rule IN (
      'unresolved_pending_policy',
      'grace_then_forfeit',
      'no_show_strike_and_refund',
      'manual_admin_split'
    )),
  single_attendee_silent_status TEXT NOT NULL DEFAULT 'pending_resolution'
    CHECK (single_attendee_silent_status IN ('pending_resolution','resolved')),
  resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO attendance_cancellation_policy_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS scheduled_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (target_type IN ('escrow','stage_competition','stage_game_match')),
  target_id UUID NOT NULL,
  host_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requires_camera_check BOOLEAN NOT NULL DEFAULT TRUE,
  scheduled_start_at TIMESTAMPTZ NOT NULL,
  check_in_window_minutes INT NOT NULL DEFAULT 10 CHECK (check_in_window_minutes = 10),
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN (
      'scheduled',
      'checked_in',
      'in_progress',
      'completed',
      'cancelled',
      'auto_cancelled',
      'no_show_review',
      'no_show_confirmed'
    )),
  reschedule_count INT NOT NULL DEFAULT 0 CHECK (reschedule_count >= 0 AND reschedule_count <= 1),
  rescheduled_from TIMESTAMPTZ,
  rescheduled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  rescheduled_at TIMESTAMPTZ,
  reschedule_reason TEXT,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  auto_cancelled_at TIMESTAMPTZ,
  auto_cancelled_reason TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (target_type, target_id)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_sessions_status_start
  ON scheduled_sessions(status, scheduled_start_at, last_activity_at);

CREATE TABLE IF NOT EXISTS session_attendance_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES scheduled_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_label TEXT NOT NULL DEFAULT 'participant',
  page_opened_at TIMESTAMPTZ,
  camera_checked_at TIMESTAMPTZ,
  camera_ready BOOLEAN NOT NULL DEFAULT FALSE,
  camera_device_label TEXT,
  checked_in_at TIMESTAMPTZ,
  check_in_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (check_in_status IN ('pending','checked_in','late','missed')),
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_session_attendance_logs_session
  ON session_attendance_logs(session_id, check_in_status);

CREATE TABLE IF NOT EXISTS attendance_no_show_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES scheduled_sessions(id) ON DELETE CASCADE,
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 500),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','confirmed_no_show','dismissed')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, reporter_id, reported_user_id),
  CHECK (reporter_id <> reported_user_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_no_show_reports_status
  ON attendance_no_show_reports(status, created_at ASC);

CREATE TABLE IF NOT EXISTS attendance_strikes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES scheduled_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id UUID REFERENCES attendance_no_show_reports(id) ON DELETE SET NULL,
  issued_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  strike_reason TEXT NOT NULL CHECK (char_length(strike_reason) BETWEEN 5 AND 500),
  points INT NOT NULL DEFAULT 1 CHECK (points BETWEEN 1 AND 10),
  reference TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_strikes_user
  ON attendance_strikes(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS attendance_sponsor_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES scheduled_sessions(id) ON DELETE CASCADE,
  sponsored_id UUID,
  sponsor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  gross_amount_naira BIGINT NOT NULL CHECK (gross_amount_naira > 0),
  fee_retained_naira BIGINT NOT NULL DEFAULT 0 CHECK (fee_retained_naira >= 0),
  refund_amount_naira BIGINT NOT NULL CHECK (refund_amount_naira >= 0),
  applied_tier_label TEXT NOT NULL,
  reference TEXT UNIQUE NOT NULL,
  issued_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (fee_retained_naira + refund_amount_naira = gross_amount_naira)
);

COMMIT;
