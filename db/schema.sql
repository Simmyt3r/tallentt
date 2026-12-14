-- ChombuTar full schema v5.1
-- Safe for fresh installs and existing Neon databases.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('talent', 'client', 'dual')) DEFAULT 'dual',
  is_admin BOOLEAN NOT NULL DEFAULT false,
  country TEXT,
  lga TEXT,
  avatar_url TEXT,
  bio TEXT,
  location TEXT,
  phone TEXT,
  nin_hash TEXT,
  nin_last4 TEXT,
  bank_code TEXT,
  bank_name TEXT,
  account_number TEXT,
  account_name TEXT,
  paystack_recipient_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Drop the legacy check BEFORE converting its values. Unknown roles fail the
-- replacement check and roll back the full migration; never grant privileges.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
UPDATE users SET role = CASE lower(btrim(role))
  WHEN 'creator' THEN 'talent' WHEN 'employer' THEN 'client' ELSE lower(btrim(role)) END;
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'dual';

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS nin_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS nin_last4 TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bank_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bank_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_number TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS paystack_recipient_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN DEFAULT false;
UPDATE users SET is_admin = false WHERE is_admin IS NULL;
ALTER TABLE users ALTER COLUMN is_admin SET DEFAULT false;
ALTER TABLE users ALTER COLUMN is_admin SET NOT NULL;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('talent', 'client', 'dual'));

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_username ON users (username);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nin_hash ON users (nin_hash) WHERE nin_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_is_admin ON users (is_admin) WHERE is_admin = true;

-- Profile UX upgrade (see db/patch-profile-ux.sql for the standalone
-- version of just this block). Adds the identity/credibility fields the
-- redesigned Profile page needs that nothing else in the schema already
-- covers — kept minimal and reusing existing columns (bio, avatar_url,
-- location/lga/country) everywhere one already exists.
--   headline        — short professional headline, both roles (Talent:
--                      "Photographer & Video Editor"; Client: "Technology
--                      Company"). Distinct from `bio`, which is the longer
--                      About text.
--   skills          — Talent's profile-level skill chips. Deliberately
--                      separate from hats.skills (per-listing tags used
--                      for search/matching) — this is the person's general
--                      showcased skillset, not tied to one hat.
--   industry        — Client's Industry / Business Areas chips. Same
--                      shape as `skills` but semantically distinct, so
--                      kept as its own column rather than overloading one
--                      array for two different concepts (see PROFILE.md
--                      section 10).
--   company_suffix  — Client's legal suffix (Ltd., Inc., ...), stored
--                      separately from full_name so the app can render it
--                      without ever guessing/fabricating one and without
--                      ever double-appending it.
--   website          — one professional/portfolio link, shown on Share/About.
ALTER TABLE users ADD COLUMN IF NOT EXISTS headline TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS skills TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS industry TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_suffix TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS website TEXT;
-- Rich professional introduction distinct from the original short bio.
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_statement TEXT;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_profile_statement_length_check;
ALTER TABLE users ADD CONSTRAINT users_profile_statement_length_check CHECK (
  profile_statement IS NULL OR char_length(profile_statement) <= 2000);

UPDATE users SET skills = '{}' WHERE skills IS NULL;
UPDATE users SET industry = '{}' WHERE industry IS NULL;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_headline_length_check;
ALTER TABLE users ADD CONSTRAINT users_headline_length_check CHECK (headline IS NULL OR char_length(headline) <= 80);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_website_length_check;
ALTER TABLE users ADD CONSTRAINT users_website_length_check CHECK (website IS NULL OR char_length(website) <= 300);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_company_suffix_check;
ALTER TABLE users ADD CONSTRAINT users_company_suffix_check
  CHECK (company_suffix IS NULL OR company_suffix IN ('Ltd.', 'Limited', 'Inc.', 'LLC', 'PLC', 'LLP', 'Corp.'));

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT UNIQUE NOT NULL,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  hat_title TEXT NOT NULL,
  username TEXT NOT NULL,
  verified_name TEXT,
  is_verified BOOLEAN DEFAULT false,
  category TEXT NOT NULL,
  skills TEXT[],
  hat_type TEXT CHECK (hat_type IN ('Full-time','Part-time','Freelance','Contract','One-Off')) DEFAULT 'Freelance',
  hiring_duration TEXT,
  delivery_mode TEXT CHECK (delivery_mode IN ('Physical','Remote','Hybrid')),
  country TEXT,
  country_flag TEXT,
  currency TEXT DEFAULT 'NGN',
  lga TEXT,
  motto TEXT CHECK (char_length(motto) <= 80),
  price_type TEXT CHECK (price_type IN ('fixed','range')) DEFAULT 'fixed',
  price_min INT,
  price_max INT,
  price_negotiable BOOLEAN DEFAULT false,
  rate INT,
  rate_unit TEXT CHECK (rate_unit IN ('hr','day','week','month','year','custom')),
  rate_unit_custom TEXT,
  active BOOLEAN DEFAULT true,
  feed_visible BOOLEAN NOT NULL DEFAULT false,
  availability BOOLEAN DEFAULT true,
  available_days TEXT[] NOT NULL DEFAULT ARRAY['mon','tue','wed','thu','fri','sat','sun']::TEXT[],
  available_from TIME,
  available_to TIME,
  role TEXT CHECK (role IN ('talent','client','dual')) DEFAULT 'talent',
  rating DECIMAL DEFAULT 0,
  bookings INT DEFAULT 0,
  likes INT DEFAULT 0,
  views INT DEFAULT 0,
  comments_count INT DEFAULT 0,
  orbit_score INT DEFAULT 0,
  jobs_posted INT DEFAULT 0,
  spent INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Feed publication is opt-in, independently of availability and Showroom media.
ALTER TABLE hats ADD COLUMN IF NOT EXISTS feed_visible BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF to_regclass('public.orbits') IS NOT NULL AND to_regclass('public.categories') IS NULL THEN
    ALTER TABLE orbits RENAME TO categories;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'hats' AND column_name = 'orbit'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'hats' AND column_name = 'category'
  ) THEN
    ALTER TABLE hats RENAME COLUMN orbit TO category;
  END IF;
END $$;

ALTER TABLE hats ADD COLUMN IF NOT EXISTS category TEXT;
UPDATE hats SET category = 'Tech & Digital Services' WHERE category IS NULL;
ALTER TABLE hats ALTER COLUMN category SET NOT NULL;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS hiring_duration TEXT;
-- Rich per-Hat job requirements or service scope, distinct from the tagline.
ALTER TABLE hats ADD COLUMN IF NOT EXISTS job_requirements TEXT;
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_job_requirements_length_check;
ALTER TABLE hats ADD CONSTRAINT hats_job_requirements_length_check CHECK (
  job_requirements IS NULL OR char_length(job_requirements) <= 3000);

ALTER TABLE hats ADD COLUMN IF NOT EXISTS delivery_mode TEXT;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS price_type TEXT DEFAULT 'fixed';
ALTER TABLE hats ADD COLUMN IF NOT EXISTS price_negotiable BOOLEAN DEFAULT false;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS rate INT;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS rate_unit TEXT;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS rate_unit_custom TEXT;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS available_days TEXT[] NOT NULL DEFAULT ARRAY['mon','tue','wed','thu','fri','sat','sun']::TEXT[];
ALTER TABLE hats ADD COLUMN IF NOT EXISTS available_from TIME;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS available_to TIME;
UPDATE hats
SET available_days = ARRAY['mon','tue','wed','thu','fri','sat','sun']::TEXT[]
WHERE available_days IS NULL OR cardinality(available_days) = 0;
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_available_days_check;
ALTER TABLE hats ADD CONSTRAINT hats_available_days_check CHECK (
  cardinality(available_days) BETWEEN 1 AND 7
  AND available_days <@ ARRAY['mon','tue','wed','thu','fri','sat','sun']::TEXT[]
);
ALTER TABLE hats ADD COLUMN IF NOT EXISTS views INT DEFAULT 0;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS comments_count INT DEFAULT 0;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS jobs_posted INT DEFAULT 0;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS spent INT DEFAULT 0;
ALTER TABLE hats ALTER COLUMN price_min DROP NOT NULL;
ALTER TABLE hats ALTER COLUMN price_min DROP DEFAULT;
UPDATE hats SET hat_type = 'Full-time' WHERE hat_type = 'Fulltime';
UPDATE hats SET price_type = 'fixed', rate = COALESCE(rate, price_min), rate_unit = COALESCE(rate_unit, 'custom')
WHERE price_type IS NULL OR (price_max IS NULL OR price_max = price_min);
UPDATE hats SET price_type = 'range' WHERE price_max IS NOT NULL AND price_max <> price_min;

-- Hat Name: a short nickname for the listing (e.g. "Weekend Wedding
-- Package"), shown as the feed card's headline. Separate from hat_title,
-- which stays "what service" / "who you're looking for" — the two answer
-- different questions on the Create/Edit Hat form. Backfilled from the
-- existing title so old listings still show something, then locked to
-- NOT NULL for anything saved from here on (see api/_lib/hatFields.js).
ALTER TABLE hats ADD COLUMN IF NOT EXISTS hat_name TEXT;
UPDATE hats SET hat_name = hat_title WHERE hat_name IS NULL;
ALTER TABLE hats ALTER COLUMN hat_name SET NOT NULL;

ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_hat_type_check;
ALTER TABLE hats ADD CONSTRAINT hats_hat_type_check CHECK (hat_type IN ('Full-time','Part-time','Freelance','Contract','One-Off'));
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_hiring_duration_check;
ALTER TABLE hats ADD CONSTRAINT hats_hiring_duration_check CHECK (
  hiring_duration IS NULL OR hiring_duration IN ('1 month','3 months','6 months','1 year','1 year (renewable)','Permanent job')
);
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_delivery_mode_check;
ALTER TABLE hats ADD CONSTRAINT hats_delivery_mode_check CHECK (delivery_mode IS NULL OR delivery_mode IN ('Physical','Remote','Hybrid'));
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_price_type_check;
ALTER TABLE hats ADD CONSTRAINT hats_price_type_check CHECK (price_type IN ('fixed','range'));
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_rate_unit_check;
ALTER TABLE hats ADD CONSTRAINT hats_rate_unit_check CHECK (rate_unit IS NULL OR rate_unit IN ('hr','day','week','month','year','custom'));
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_role_check;
ALTER TABLE hats ADD CONSTRAINT hats_role_check CHECK (role IN ('talent','client','dual'));
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_hat_name_length_check;
ALTER TABLE hats ADD CONSTRAINT hats_hat_name_length_check CHECK (char_length(hat_name) <= 60);

-- Section 2 — BentoCard Engagement Types
ALTER TABLE hats ADD COLUMN IF NOT EXISTS engagement_status TEXT NOT NULL DEFAULT 'Talent';
ALTER TABLE hats ADD COLUMN IF NOT EXISTS engagement_type TEXT NOT NULL DEFAULT 'Paid Booking';
ALTER TABLE hats ADD COLUMN IF NOT EXISTS engagement_niche TEXT;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS engagement_fields JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_engagement_status_check;
ALTER TABLE hats ADD CONSTRAINT hats_engagement_status_check CHECK (engagement_status IN ('Talent','Client'));
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_engagement_type_check;
ALTER TABLE hats ADD CONSTRAINT hats_engagement_type_check CHECK (engagement_type IN (
  'Paid Booking',
  'Collaboration',
  'Sponsorship',
  'Hire',
  'Volunteer / Exposure',
  'Post a Challenge',
  'Mentorship / Coaching',
  'Audition / Tryout',
  'Workshop / Masterclass',
  'Exhibition / Showcase',
  'Investment / Partnership'
));
ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_engagement_niche_length_check;
ALTER TABLE hats ADD CONSTRAINT hats_engagement_niche_length_check CHECK (
  engagement_niche IS NULL OR char_length(engagement_niche) <= 160
);

DROP INDEX IF EXISTS idx_hats_orbit;
CREATE INDEX IF NOT EXISTS idx_hats_user ON hats (user_id);
CREATE INDEX IF NOT EXISTS idx_hats_category ON hats (category);
CREATE INDEX IF NOT EXISTS idx_hats_role ON hats (role);
CREATE INDEX IF NOT EXISTS idx_hats_active ON hats (active);

CREATE TABLE IF NOT EXISTS hat_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hat_id UUID REFERENCES hats(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  public_id TEXT NOT NULL,
  type TEXT CHECK (type IN ('image','video','audio')),
  caption TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE hat_media ADD COLUMN IF NOT EXISTS caption TEXT;
CREATE INDEX IF NOT EXISTS idx_hat_media_hat ON hat_media (hat_id);

-- Existing media retain legacy status so activation does not hide old listings.
-- Newly uploaded media are 'pending' only when screening enforcement is enabled.
ALTER TABLE hat_media ADD COLUMN IF NOT EXISTS screening_status TEXT NOT NULL DEFAULT 'legacy'
  CHECK (screening_status IN ('legacy','pending','processing','passed','held','rejected'));
ALTER TABLE hat_media ADD COLUMN IF NOT EXISTS screening_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hat_media ADD COLUMN IF NOT EXISTS screening_reason TEXT;
ALTER TABLE hat_media ADD COLUMN IF NOT EXISTS screening_checked_at TIMESTAMPTZ;
ALTER TABLE hat_media ADD COLUMN IF NOT EXISTS screening_locked_at TIMESTAMPTZ;
ALTER TABLE hat_media ADD COLUMN IF NOT EXISTS screening_lock_token UUID;
ALTER TABLE hat_media ADD COLUMN IF NOT EXISTS screening_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_hat_media_screening_queue
  ON hat_media (screening_status, screening_retry_at, created_at)
  WHERE screening_status IN ('pending','processing');
CREATE INDEX IF NOT EXISTS idx_hat_media_screening_reviews
  ON hat_media (screening_checked_at, id)
  WHERE screening_status IN ('held','rejected');
CREATE INDEX IF NOT EXISTS idx_hat_media_public_id ON hat_media (public_id);


-- Approved creator customization. No arbitrary user CSS/HTML or poster overlays.
CREATE TABLE IF NOT EXISTS hat_presentation (
  hat_id UUID PRIMARY KEY REFERENCES hats(id) ON DELETE CASCADE,
  accent TEXT NOT NULL DEFAULT 'electric'
    CHECK (accent IN ('electric','coral','forest','violet','rose','slate','ocean','amber')),
  template TEXT NOT NULL DEFAULT 'minimal'
    CHECK (template IN ('minimal','bold','media-first','editorial','dark')),
  bento_mode TEXT NOT NULL DEFAULT 'standard' CHECK (bento_mode IN ('standard','flyer')),
  flyer_public_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE hat_presentation ADD COLUMN IF NOT EXISTS bento_mode TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE hat_presentation ADD COLUMN IF NOT EXISTS flyer_public_id TEXT;
ALTER TABLE hat_presentation ADD COLUMN IF NOT EXISTS card_purpose TEXT;
ALTER TABLE hat_presentation DROP CONSTRAINT IF EXISTS hat_presentation_bento_mode_check;
ALTER TABLE hat_presentation ADD CONSTRAINT hat_presentation_bento_mode_check CHECK (bento_mode IN ('standard','flyer'));


-- Database-backed runtime Showroom screening settings. Secrets are encrypted in the API.
-- The root encryption key remains server-side (SHOWROOM_CONFIG_ENCRYPTION_KEY or JWT_SECRET).
-- Screening operational history is server-side and intentionally excludes secrets.
-- Server-issued upload permits bind Cloudinary public IDs to authenticated users.
-- Existing published media is not retroactively blocked by this migration.
CREATE TABLE IF NOT EXISTS hat_media_upload_permits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL UNIQUE,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('image','video')),
  declared_mime TEXT NOT NULL,
  declared_bytes INTEGER NOT NULL CHECK (declared_bytes > 0 AND declared_bytes <= 20971520),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '1 hour'),
  claimed_hat_id UUID REFERENCES hats(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_hat_media_permits_user ON hat_media_upload_permits (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hat_media_permits_expiration ON hat_media_upload_permits (expires_at) WHERE claimed_at IS NULL;

CREATE TABLE IF NOT EXISTS showroom_screening_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL CHECK (source IN ('admin','worker')),
  triggered_by UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','failed')),
  checked INTEGER NOT NULL DEFAULT 0,
  passed INTEGER NOT NULL DEFAULT 0,
  held INTEGER NOT NULL DEFAULT 0,
  retried INTEGER NOT NULL DEFAULT 0,
  error_code TEXT
);
CREATE INDEX IF NOT EXISTS idx_showroom_screening_runs_recent
  ON showroom_screening_runs (started_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS showroom_screening_config (
 singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton = true),
 cloud_name TEXT,
 vision_key_encrypted TEXT,
 worker_secret_encrypted TEXT,
 enabled BOOLEAN,
 updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Showroom users publish automatically. Reports are deduplicated per user and
-- grouped into an exceptions-only admin queue, not a manual approval pipeline.
CREATE TABLE IF NOT EXISTS showroom_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hat_id UUID NOT NULL REFERENCES hats(id) ON DELETE CASCADE,
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('contact_bypass','spam','unsafe_content','impersonation','other')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hat_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_showroom_reports_reporter ON showroom_reports (reporter_id, created_at DESC);

CREATE TABLE IF NOT EXISTS showroom_review_state (
  hat_id UUID PRIMARY KEY REFERENCES hats(id) ON DELETE CASCADE,
  report_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'clear' CHECK (status IN ('clear','flagged','dismissed','restricted')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_showroom_review_queue ON showroom_review_state (updated_at DESC) WHERE status = 'flagged';

-- Apply after db/schema.sql on existing installations.
-- Normal Showroom listings are automatically admitted; this table handles exceptions only.
CREATE TABLE IF NOT EXISTS showroom_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hat_id UUID NOT NULL REFERENCES hats(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  explanation TEXT NOT NULL CHECK (char_length(explanation) BETWEEN 15 AND 1000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_showroom_appeal_pending ON showroom_appeals (hat_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_showroom_appeals_queue ON showroom_appeals (created_at, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_showroom_appeals_owner ON showroom_appeals (user_id, created_at DESC);


CREATE TABLE IF NOT EXISTS hat_likes (
  hat_id UUID REFERENCES hats(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  reaction TEXT NOT NULL DEFAULT 'like',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (hat_id, user_id)
);
ALTER TABLE hat_likes ADD COLUMN IF NOT EXISTS reaction TEXT NOT NULL DEFAULT 'like';

CREATE TABLE IF NOT EXISTS applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hat_id UUID NOT NULL REFERENCES hats(id) ON DELETE CASCADE,
  applicant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','rejected','withdrawn')) DEFAULT 'pending',
  message TEXT CHECK (message IS NULL OR char_length(message) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hat_id, applicant_id)
);

ALTER TABLE applications ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending';
ALTER TABLE applications ADD COLUMN IF NOT EXISTS message TEXT;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE applications ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_status_check;
ALTER TABLE applications ADD CONSTRAINT applications_status_check CHECK (status IN ('pending','accepted','rejected','withdrawn'));
CREATE INDEX IF NOT EXISTS idx_applications_applicant ON applications (applicant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_hat ON applications (hat_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_hat_applicant ON applications (hat_id, applicant_id);

CREATE TABLE IF NOT EXISTS escrows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hat_id UUID REFERENCES hats(id),
  client_id UUID REFERENCES users(id),
  talent_id UUID REFERENCES users(id),
  amount INT NOT NULL,
  status TEXT CHECK (status IN ('not_funded','secured','released','cancelled')) DEFAULT 'not_funded',
  contacts_unlocked BOOLEAN DEFAULT false,
  payment_reference TEXT,
  funded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  released_at TIMESTAMPTZ
);

ALTER TABLE escrows ADD COLUMN IF NOT EXISTS payment_reference TEXT;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS funded_at TIMESTAMPTZ;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ;
ALTER TABLE escrows DROP CONSTRAINT IF EXISTS escrows_status_check;
ALTER TABLE escrows ADD CONSTRAINT escrows_status_check CHECK (status IN ('not_funded','secured','released','cancelled','refunded'));
CREATE INDEX IF NOT EXISTS idx_escrows_client ON escrows (client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_escrows_talent ON escrows (talent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_escrows_hat ON escrows (hat_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_escrows_payment_reference ON escrows (payment_reference) WHERE payment_reference IS NOT NULL;

-- Existing checkouts may already be open in an older PWA. Freeze their prices
-- once, on upgrade, so a delayed payment cannot fund a newly negotiated amount.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'escrows' AND column_name = 'checkout_locked_at') THEN
    ALTER TABLE escrows ADD COLUMN checkout_locked_at TIMESTAMPTZ;
    UPDATE escrows SET checkout_locked_at = NOW() WHERE status = 'not_funded';
  END IF;
END $$;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS checkout_reference TEXT;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS messages_updated_at TIMESTAMPTZ;

-- Negotiation v1: every flexible-price request gets a durable deal thread.
-- Application-origin escrows are provisional until the application is accepted.
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS application_id UUID REFERENCES applications(id) ON DELETE SET NULL;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS request_kind TEXT NOT NULL DEFAULT 'booking';
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS pay_unit TEXT;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS agreed_at TIMESTAMPTZ;
UPDATE escrows e
SET currency = COALESCE(e.currency, h.currency, 'NGN'),
    pay_unit = COALESCE(e.pay_unit, CASE WHEN h.rate_unit = 'custom' THEN h.rate_unit_custom ELSE h.rate_unit END)
FROM hats h
WHERE h.id = e.hat_id AND (e.currency IS NULL OR e.pay_unit IS NULL);
UPDATE escrows SET request_kind = CASE WHEN application_id IS NULL THEN 'booking' ELSE 'application' END
WHERE request_kind IS NULL OR request_kind NOT IN ('booking','application');
ALTER TABLE escrows DROP CONSTRAINT IF EXISTS escrows_request_kind_check;
ALTER TABLE escrows ADD CONSTRAINT escrows_request_kind_check CHECK (request_kind IN ('booking','application'));
-- Link legacy Client-Hat application deals to their original application.
WITH legacy_application_deals AS (
  SELECT DISTINCT ON (a.id)
         a.id AS application_id,
         e.id AS escrow_id
  FROM applications a
  JOIN hats h ON h.id = a.hat_id
  JOIN escrows e
    ON e.hat_id = a.hat_id
   AND e.client_id = h.user_id
   AND e.talent_id = a.applicant_id
  WHERE e.application_id IS NULL
    AND h.role = 'client'
  ORDER BY a.id,
           CASE WHEN e.status IN ('not_funded','secured') THEN 0 ELSE 1 END,
           e.created_at DESC
)
UPDATE escrows e
SET application_id = legacy.application_id,
    request_kind = 'application'
FROM legacy_application_deals legacy
WHERE e.id = legacy.escrow_id;

-- Pending Range applications created before negotiation v1 need a thread
-- before they can be accepted. Create the provisional deal record once.
INSERT INTO escrows
  (hat_id, client_id, talent_id, amount, application_id, request_kind, currency, pay_unit, contacts_unlocked)
SELECT h.id, h.user_id, a.applicant_id, h.price_min, a.id, 'application',
       COALESCE(h.currency, 'NGN'),
       CASE WHEN h.rate_unit = 'custom' THEN h.rate_unit_custom ELSE h.rate_unit END,
       false
FROM applications a
JOIN hats h ON h.id = a.hat_id
LEFT JOIN escrows e ON e.application_id = a.id
WHERE a.status = 'pending'
  AND h.role = 'client'
  AND h.price_type = 'range'
  AND e.id IS NULL;

-- Deals accepted before negotiation v1 already had a final operational
-- amount under the legacy rules. Mark those as agreed so deployment does
-- not push completed decisions back into negotiation.
UPDATE escrows
SET agreed_at = COALESCE(agreed_at, created_at)
WHERE contacts_unlocked = true AND agreed_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_escrows_application ON escrows (application_id) WHERE application_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_escrows_checkout_reference ON escrows (checkout_reference) WHERE checkout_reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS booking_messages (
  id BIGSERIAL PRIMARY KEY,
  escrow_id UUID NOT NULL REFERENCES escrows(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id),
  recipient_id UUID NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('message', 'offer')),
  body TEXT NOT NULL CHECK (char_length(body) <= 2000),
  amount INT,
  currency TEXT,
  pay_unit TEXT,
  offer_status TEXT,
  client_token UUID NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (escrow_id, sender_id, client_token),
  CHECK ((kind = 'message' AND char_length(btrim(body)) > 0 AND amount IS NULL AND offer_status IS NULL)
    OR (kind = 'offer' AND amount IS NOT NULL AND amount > 0 AND offer_status IS NOT NULL
      AND offer_status IN ('pending', 'accepted', 'declined', 'withdrawn', 'superseded')))
);
CREATE INDEX IF NOT EXISTS idx_booking_messages_thread ON booking_messages (escrow_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_booking_messages_unread ON booking_messages (escrow_id, recipient_id) WHERE read_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_messages_pending_offer ON booking_messages (escrow_id) WHERE offer_status = 'pending';
ALTER TABLE booking_messages ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE booking_messages ADD COLUMN IF NOT EXISTS pay_unit TEXT;
UPDATE booking_messages m
SET currency = COALESCE(m.currency, e.currency),
    pay_unit = COALESCE(m.pay_unit, e.pay_unit)
FROM escrows e
WHERE e.id = m.escrow_id AND (m.currency IS NULL OR m.pay_unit IS NULL);

CREATE TABLE IF NOT EXISTS wallets (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('topup','escrow_fund','escrow_release','withdrawal','refund')),
  amount INT NOT NULL CHECK (amount > 0),
  balance_after INT NOT NULL CHECK (balance_after >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending','success','failed')) DEFAULT 'success',
  reference TEXT,
  escrow_id UUID REFERENCES escrows(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_type_check;
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_type_check CHECK (type IN ('topup','escrow_fund','escrow_start','escrow_release','withdrawal','refund',
  'live_stake','live_stake_refund','live_prize','live_owner_share','live_bet_stake','live_bet_payout','live_bet_refund',
  'live_gift_sent','live_gift_earning','live_sponsor_rent','live_sponsor_rain','live_support_sent','live_support_earning'));
ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_status_check;
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_status_check CHECK (status IN ('pending','success','failed'));
CREATE INDEX IF NOT EXISTS idx_wallet_transactions_user ON wallet_transactions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_transactions_escrow ON wallet_transactions (escrow_id) WHERE escrow_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_transactions_reference ON wallet_transactions (reference) WHERE reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) <= 120),
  body TEXT CHECK (body IS NULL OR char_length(body) <= 500),
  link_url TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_notifications_visible_user ON notifications (user_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_vibes_first_ten_milestone ON notifications(user_id,(metadata->>'post_id')) WHERE type='vibes_first_ten';
-- General subscriber messaging is distinct from money-backed Deal conversations.
CREATE TABLE IF NOT EXISTS community_threads (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 initiator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending'
   CHECK(status IN ('pending','accepted','declined','blocked')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 CHECK(initiator_id<>recipient_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_community_members ON community_threads(
 LEAST(initiator_id,recipient_id),GREATEST(initiator_id,recipient_id));
CREATE INDEX IF NOT EXISTS idx_community_initiator ON community_threads(initiator_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_recipient ON community_threads(recipient_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS community_messages (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 thread_id UUID NOT NULL REFERENCES community_threads(id) ON DELETE CASCADE,
 sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL CHECK(char_length(btrim(body)) BETWEEN 1 AND 2000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_community_messages_thread
 ON community_messages(thread_id,created_at DESC,id DESC);

CREATE TABLE IF NOT EXISTS conversation_visibility (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  escrow_id UUID NOT NULL REFERENCES escrows(id) ON DELETE CASCADE,
  hidden_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, escrow_id)
);


ALTER TABLE notifications ADD COLUMN IF NOT EXISTS type TEXT;
UPDATE notifications SET type = 'system' WHERE type IS NULL;
ALTER TABLE notifications ALTER COLUMN type SET NOT NULL;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS title TEXT;
UPDATE notifications SET title = 'Notification' WHERE title IS NULL;
ALTER TABLE notifications ALTER COLUMN title SET NOT NULL;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS body TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS link_url TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;
UPDATE notifications SET metadata = '{}'::jsonb WHERE metadata IS NULL;
ALTER TABLE notifications ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;
ALTER TABLE notifications ALTER COLUMN metadata SET NOT NULL;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
UPDATE notifications SET created_at = NOW() WHERE created_at IS NULL;
ALTER TABLE notifications ALTER COLUMN created_at SET DEFAULT NOW();
ALTER TABLE notifications ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_title_length_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_title_length_check CHECK (char_length(title) <= 120);
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_body_length_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_body_length_check CHECK (body IS NULL OR char_length(body) <= 500);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications (user_id, created_at DESC) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  failure_count INT NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  last_success_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  deals BOOLEAN NOT NULL DEFAULT true,
  negotiations BOOLEAN NOT NULL DEFAULT true,
  messages BOOLEAN NOT NULL DEFAULT true,
  payments BOOLEAN NOT NULL DEFAULT true,
  live BOOLEAN NOT NULL DEFAULT true,
  marketing BOOLEAN NOT NULL DEFAULT true,
  associates BOOLEAN NOT NULL DEFAULT true,
  vibes_mode TEXT NOT NULL DEFAULT 'digest',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS notification_daily_digests (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  digest_day DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'sending' CHECK(status IN ('sending','sent')),
  attempts INT NOT NULL DEFAULT 1,
  sent_at TIMESTAMPTZ,
  PRIMARY KEY(user_id,digest_day)
);

CREATE TABLE IF NOT EXISTS push_vapid_config (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton = true),
  public_key TEXT NOT NULL,
  private_key_ciphertext TEXT NOT NULL,
  private_key_iv TEXT NOT NULL,
  private_key_tag TEXT NOT NULL,
  subject TEXT NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_admin ON admin_audit_logs (admin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target ON admin_audit_logs (target_type, target_id);

CREATE TABLE IF NOT EXISTS leak_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  message TEXT,
  masked BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO categories (name) VALUES
  ('Beauty & Grooming'),
  ('Fashion & Styling'),
  ('Photography & Videography'),
  ('Music & Audio'),
  ('Performing Arts & Entertainment'),
  ('Visual Arts, Design & Crafts'),
  ('Modeling & Acting'),
  ('Food & Catering'),
  ('Events & Hospitality'),
  ('Health, Wellness & Fitness'),
  ('Home Services & Skilled Trades'),
  ('Tech & Digital Services'),
  ('Business, Admin & Professional Services'),
  ('Education & Training')
ON CONFLICT (name) DO NOTHING;

-- Booking completion migration (kept identical to db/booking-completion.sql).
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS work_status TEXT NOT NULL DEFAULT 'in_progress';
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS work_version INT NOT NULL DEFAULT 0;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;
UPDATE escrows SET work_status = 'completed' WHERE status = 'released' AND work_status = 'in_progress';
ALTER TABLE escrows DROP CONSTRAINT IF EXISTS escrows_status_check;
ALTER TABLE escrows ADD CONSTRAINT escrows_status_check
  CHECK (status IN ('not_funded', 'secured', 'released', 'cancelled', 'refunded'));
ALTER TABLE escrows DROP CONSTRAINT IF EXISTS escrows_work_state_check;
ALTER TABLE escrows ADD CONSTRAINT escrows_work_state_check CHECK (
  work_version >= 0 AND (
    (status IN ('not_funded', 'cancelled') AND work_status = 'in_progress') OR
    (status = 'secured' AND work_status IN ('awaiting_start', 'in_progress', 'submitted', 'revision_requested', 'awaiting_completion', 'disputed')) OR
    (status = 'released' AND work_status = 'completed') OR
    (status = 'refunded' AND work_status = 'refunded')
  )
);

CREATE TABLE IF NOT EXISTS booking_events (
  id BIGSERIAL PRIMARY KEY,
  escrow_id UUID NOT NULL REFERENCES escrows(id),
  actor_id UUID NOT NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK (action IN ('submit_delivery', 'request_revision', 'open_dispute', 'approve_delivery', 'resolve_release', 'resolve_refund')),
  note TEXT NOT NULL CHECK (char_length(note) <= 2000),
  expected_version INT NOT NULL CHECK (expected_version >= 0),
  client_token UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (escrow_id, actor_id, client_token),
  UNIQUE (escrow_id, expected_version)
);
CREATE INDEX IF NOT EXISTS idx_booking_events_history ON booking_events (escrow_id, id DESC);

CREATE TABLE IF NOT EXISTS booking_disputes (
  escrow_id UUID PRIMARY KEY REFERENCES escrows(id),
  opened_by UUID NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'released', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_by UUID REFERENCES users(id),
  resolution_note TEXT,
  resolved_at TIMESTAMPTZ,
  CHECK ((status = 'open' AND resolved_by IS NULL AND resolution_note IS NULL AND resolved_at IS NULL)
    OR (status <> 'open' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL
      AND resolution_note IS NOT NULL AND char_length(btrim(resolution_note)) BETWEEN 1 AND 2000))
);
CREATE INDEX IF NOT EXISTS idx_booking_disputes_queue ON booking_disputes (status, created_at, escrow_id);
-- A booking can fund exactly one final wallet credit, release OR refund.
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_booking_settlement ON wallet_transactions (escrow_id)
  WHERE escrow_id IS NOT NULL AND type IN ('escrow_release', 'refund') AND status = 'success';

-- ============================================================================
-- Combutar Live — Arena Hall (1v1 competitions) + Stage Hall (performances).
-- See api/_lib/live.js for the settlement/scoring logic that reads and
-- writes these tables.
-- ============================================================================

-- Fixed catalog of Arena games. owner_id is the rights-holder account that
-- gets the 10% "game owner" cut on settlement (see live.js splitPot()) —
-- nullable because Ludo/CODM have no ChombuTar-side owner account yet; that
-- 10% simply stays unallocated (with the platform) until an admin sets one.
CREATE TABLE IF NOT EXISTS live_games (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  verification TEXT NOT NULL CHECK (verification IN ('engine', 'referee')),
  owner_id UUID REFERENCES users(id),
  active BOOLEAN NOT NULL DEFAULT true
);
INSERT INTO live_games (code, name, verification) VALUES
  ('chess', 'Chess', 'engine'),
  ('draughts', 'Draught', 'engine'),
  ('ludo', 'Ludo', 'referee'),
  ('codm', 'CODM', 'referee')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS live_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hall TEXT NOT NULL CHECK (hall IN ('arena', 'stage')),
  host_id UUID NOT NULL REFERENCES users(id),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  -- Arena only.
  game TEXT REFERENCES live_games(code),
  stake INT CHECK (stake IS NULL OR stake > 0),
  verification TEXT CHECK (verification IS NULL OR verification IN ('engine', 'referee')),
  -- If set, only this user may take the second Arena seat — how a Stage
  -- "I challenge you" turns into a targeted Arena invite (see live.js
  -- challenge()). NULL means open to whichever talent joins first.
  invited_user_id UUID REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'live', 'reported', 'disputed', 'completed', 'cancelled')),
  winner_id UUID REFERENCES users(id),
  -- Set when a result is first reported; the opponent has
  -- dispute_window_seconds to dispute it before it auto-settles as reported
  -- (checked lazily — see live.js maybeAutoSettle()).
  dispute_opened_at TIMESTAMPTZ,
  dispute_window_seconds INT NOT NULL DEFAULT 30,
  dispute_reason TEXT CHECK (dispute_reason IS NULL OR char_length(dispute_reason) <= 1000),
  settled_at TIMESTAMPTZ,
  -- Stage only: audience can request Audio-Only mode client-side; this just
  -- records the host started the room framed that way for the data-cost copy.
  audio_only BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  CHECK ((hall = 'arena' AND game IS NOT NULL AND stake IS NOT NULL AND verification IS NOT NULL)
      OR (hall = 'stage' AND game IS NULL AND stake IS NULL AND verification IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_live_rooms_hall_status ON live_rooms (hall, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_rooms_host ON live_rooms (host_id, created_at DESC);

-- Arena: the two competing players. A row is inserted for the host at
-- create_room and for the opponent at join_room.
CREATE TABLE IF NOT EXISTS live_room_players (
  room_id UUID NOT NULL REFERENCES live_rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id)
);

-- Spectator backing on an Arena match — play money from the same wallet,
-- not real betting. One open back per spectator per room. Settled
-- parimutuel-style in live.js settleRoom(): winners split the full pool
-- proportionally to their own stake, no house cut.
CREATE TABLE IF NOT EXISTS live_bets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES live_rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  backing_user_id UUID NOT NULL REFERENCES users(id),
  amount INT NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'won', 'lost', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_live_bets_room ON live_bets (room_id);

-- Stage: one-way likes (never unliked — see live.js like(), which is
-- deliberately not the toggle pattern hat_likes uses, so Orbit Score can't
-- be farmed by like/unlike/like) and gifts, both of which build the host's
-- live_orbit_score below.
CREATE TABLE IF NOT EXISTS live_likes (
  room_id UUID NOT NULL REFERENCES live_rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS live_gifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES live_rooms(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id),
  gift_type TEXT NOT NULL,
  amount INT NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_live_gifts_room ON live_gifts (room_id, created_at DESC);

-- Stage reputation — separate from hats.orbit_score, which is a per-hat
-- completeness/confidence score recomputed on every save (see
-- api/_lib/orbitScore.js). live_orbit_score only ever goes up, earned from
-- likes and gifts received while live on Stage (see live.js).
ALTER TABLE users ADD COLUMN IF NOT EXISTS live_orbit_score INT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_users_live_orbit_score ON users (live_orbit_score DESC);

-- Sponsor Hall: brands renting a placement inside a Stage room. One
-- placement per room. rain_amount, if any, is distributed on the way in —
-- see live.js rentSponsorSlot() — to that room's current audience (everyone
-- who has liked or gifted it so far); there's no persistent viewer roster,
-- so that's the closest proxy for "who's watching" this can offer for now.
CREATE TABLE IF NOT EXISTS live_sponsor_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES live_rooms(id) ON DELETE CASCADE,
  sponsor_id UUID NOT NULL REFERENCES users(id),
  placement TEXT NOT NULL
    CHECK (placement IN ('led_ribbon', 'side_poster_left', 'side_poster_right', 'roof_screen', 'seats')),
  brand_name TEXT NOT NULL CHECK (char_length(btrim(brand_name)) BETWEEN 1 AND 60),
  message TEXT CHECK (message IS NULL OR char_length(message) <= 140),
  rain_amount INT NOT NULL DEFAULT 0 CHECK (rain_amount >= 0),
  amount_paid INT NOT NULL CHECK (amount_paid > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (room_id, placement)
);
CREATE INDEX IF NOT EXISTS idx_live_sponsor_slots_room ON live_sponsor_slots (room_id);

-- New wallet_transaction types for Live's money movements, on top of the
-- existing topup/escrow_fund/escrow_release/withdrawal/refund set.
ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_type_check;
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_type_check
  CHECK (type IN ('topup', 'escrow_fund', 'escrow_release', 'withdrawal', 'refund',
                   'live_stake', 'live_stake_refund', 'live_prize', 'live_owner_share',
                   'live_bet_stake', 'live_bet_payout', 'live_bet_refund',
                   'live_gift_sent', 'live_gift_earning',
                   'live_sponsor_rent', 'live_sponsor_rain', 'live_support_sent', 'live_support_earning',
                   'escrow_start'));
ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS room_id UUID REFERENCES live_rooms(id);
CREATE INDEX IF NOT EXISTS idx_wallet_transactions_room ON wallet_transactions (room_id) WHERE room_id IS NOT NULL;
COMMIT;

-- Run before deploying QR settlement APIs. Atomic and safe to repeat.
BEGIN;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS work_started_at TIMESTAMPTZ;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS start_released_amount INT NOT NULL DEFAULT 0;
ALTER TABLE escrows DROP CONSTRAINT IF EXISTS escrows_work_state_check;

-- Existing funded bookings in progress can use the new start checkpoint.
-- Already submitted bookings retain their state and settle their full
-- remaining balance at completion; no historical payout is fabricated.
UPDATE escrows SET work_status = 'awaiting_start'
WHERE status = 'secured' AND work_status = 'in_progress' AND work_started_at IS NULL;

ALTER TABLE escrows DROP CONSTRAINT IF EXISTS escrows_qr_balance_check;
ALTER TABLE escrows ADD CONSTRAINT escrows_qr_balance_check CHECK (
  start_released_amount BETWEEN 0 AND amount
  AND (work_started_at IS NOT NULL OR start_released_amount = 0)
);
ALTER TABLE escrows ADD CONSTRAINT escrows_work_state_check CHECK (
  work_version >= 0 AND (
    (status IN ('not_funded', 'cancelled') AND work_status = 'in_progress') OR
    (status = 'secured' AND work_status IN ('awaiting_start', 'in_progress', 'submitted', 'revision_requested', 'awaiting_completion', 'disputed')) OR
    (status = 'released' AND work_status = 'completed') OR
    (status = 'refunded' AND work_status = 'refunded')
  )
);

ALTER TABLE booking_events DROP CONSTRAINT IF EXISTS booking_events_action_check;
ALTER TABLE booking_events ADD CONSTRAINT booking_events_action_check CHECK (
  action IN ('scan_start', 'scan_completion', 'submit_delivery', 'request_revision',
             'open_dispute', 'approve_delivery', 'resolve_release', 'resolve_refund')
);

ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_type_check;
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_type_check CHECK (
  type IN ('topup', 'escrow_fund', 'escrow_start', 'escrow_release', 'withdrawal', 'refund',
           'live_stake', 'live_stake_refund', 'live_prize', 'live_owner_share',
           'live_bet_stake', 'live_bet_payout', 'live_bet_refund',
           'live_gift_sent', 'live_gift_earning', 'live_sponsor_rent', 'live_sponsor_rain',
           'live_support_sent', 'live_support_earning')
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_booking_start_release ON wallet_transactions (escrow_id)
  WHERE escrow_id IS NOT NULL AND type = 'escrow_start' AND status = 'success';

CREATE TABLE IF NOT EXISTS booking_qr_tokens (
  escrow_id UUID NOT NULL REFERENCES escrows(id),
  stage TEXT NOT NULL CHECK (stage IN ('start', 'completion')),
  token_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (escrow_id, stage)
);
COMMIT;


-- chombuTar Vibes community, additive and safe to rerun.
BEGIN;
CREATE TABLE IF NOT EXISTS vibes_posts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 10000),
 media JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(media) = 'array' AND jsonb_array_length(media) <= 10),
 moderation_status TEXT NOT NULL DEFAULT 'visible' CHECK (moderation_status IN ('visible','held','removed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 edited_at TIMESTAMPTZ,
 deleted_at TIMESTAMPTZ,
 CHECK (char_length(btrim(body)) > 0 OR jsonb_array_length(media) > 0)
);
CREATE INDEX IF NOT EXISTS idx_vibes_posts_feed ON vibes_posts (created_at DESC,id DESC)
 WHERE deleted_at IS NULL AND moderation_status='visible';
CREATE INDEX IF NOT EXISTS idx_vibes_posts_author ON vibes_posts (author_id,created_at DESC);
CREATE TABLE IF NOT EXISTS vibes_likes (
 post_id UUID NOT NULL REFERENCES vibes_posts(id) ON DELETE CASCADE,
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(post_id,user_id)
);
CREATE TABLE IF NOT EXISTS vibes_comments (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 post_id UUID NOT NULL REFERENCES vibes_posts(id) ON DELETE CASCADE,
 author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 edited_at TIMESTAMPTZ,
 deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_vibes_comments_post ON vibes_comments (post_id,created_at DESC,id DESC) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS vibes_reports (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 post_id UUID NOT NULL REFERENCES vibes_posts(id) ON DELETE CASCADE,
 reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 reason TEXT NOT NULL CHECK (reason IN ('spam','harassment','unsafe','other')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 resolution TEXT NOT NULL DEFAULT 'open'
   CHECK (resolution IN ('open','dismissed','actioned')),
 resolved_at TIMESTAMPTZ,
 resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
 UNIQUE(post_id,reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_vibes_reports_created ON vibes_reports (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vibes_reports_open ON vibes_reports(post_id,created_at DESC) WHERE resolution='open';
CREATE TABLE IF NOT EXISTS vibes_upload_permits (
 id UUID PRIMARY KEY,
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 public_id TEXT NOT NULL UNIQUE,
 declared_bytes INTEGER NOT NULL CHECK (declared_bytes BETWEEN 1 AND 20971520),
 declared_mime TEXT NOT NULL CHECK (declared_mime IN ('image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '1 hour'),
 claimed_post_id UUID REFERENCES vibes_posts(id) ON DELETE SET NULL,
 claimed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_vibes_uploads_owner ON vibes_upload_permits (user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vibes_posts_held_review ON vibes_posts(created_at DESC)
 WHERE moderation_status='held' AND deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS user_presence (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 is_visible BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS idx_user_presence_recent ON user_presence(last_seen) WHERE is_visible=TRUE;
COMMIT;


-- Apply before deploying the unified inbox API.
BEGIN;
ALTER TABLE booking_messages ADD COLUMN IF NOT EXISTS reply_to_id BIGINT REFERENCES booking_messages(id) ON DELETE SET NULL;
ALTER TABLE community_messages ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES community_messages(id) ON DELETE SET NULL;
ALTER TABLE community_messages ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_community_messages_unread ON community_messages(thread_id,sender_id) WHERE read_at IS NULL;
COMMIT;


BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS talent_card JSONB NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(talent_card) = 'object');
COMMIT;

BEGIN;
CREATE TABLE IF NOT EXISTS employment_agreements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  talent_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','active','declined','withdrawn','ended')),
  version INT NOT NULL DEFAULT 1 CHECK (version > 0),
  terms JSONB NOT NULL CHECK (jsonb_typeof(terms)='object'),
  employer_accepted_at TIMESTAMPTZ,
  talent_accepted_at TIMESTAMPTZ,
  accepted_version INT,
  ended_on DATE,
  publish_status BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (employer_id <> talent_id),
  CHECK (status NOT IN ('active','ended') OR (employer_accepted_at IS NOT NULL AND talent_accepted_at IS NOT NULL AND accepted_version IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_employment_employer ON employment_agreements(employer_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_employment_talent ON employment_agreements(talent_id,updated_at DESC);

CREATE TABLE IF NOT EXISTS employment_salary_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id UUID NOT NULL REFERENCES employment_agreements(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  due_on DATE NOT NULL,
  paid_on DATE NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('bank_transfer','cash','escrow')),
  escrow_id UUID REFERENCES escrows(id),
  status TEXT NOT NULL DEFAULT 'reported' CHECK (status IN ('reported','disputed','confirmed')),
  revision INT NOT NULL DEFAULT 1 CHECK (revision > 0),
  reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at TIMESTAMPTZ,
  received_on DATE,
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note)<=1000),
  UNIQUE (agreement_id,month),
  CHECK ((method='escrow') = (escrow_id IS NOT NULL)),
  CHECK ((status='confirmed') = (confirmed_at IS NOT NULL AND received_on IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_employment_salary_escrow ON employment_salary_periods(escrow_id) WHERE escrow_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS employment_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id UUID NOT NULL REFERENCES employment_agreements(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('message','event')),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  reply_to_id UUID REFERENCES employment_messages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_employment_messages ON employment_messages(agreement_id,created_at,id);
CREATE INDEX IF NOT EXISTS idx_employment_unread ON employment_messages(agreement_id,sender_id) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS employment_events (
  id BIGSERIAL PRIMARY KEY,
  agreement_id UUID NOT NULL REFERENCES employment_agreements(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_employment_events ON employment_events(agreement_id,id);
CREATE TABLE IF NOT EXISTS employment_commands (
  actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  command_id UUID NOT NULL,
  request_hash TEXT NOT NULL,
  result JSONB NOT NULL,
  PRIMARY KEY (actor_id,command_id)
);
COMMIT;
BEGIN;
CREATE TABLE IF NOT EXISTS reputation_events (
 id BIGSERIAL PRIMARY KEY,
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 lane TEXT NOT NULL CHECK(lane IN ('talent','employer')),
 talent TEXT NOT NULL DEFAULT '',
 source_key TEXT NOT NULL UNIQUE,
 rule_version TEXT NOT NULL DEFAULT 'v1',
 reason TEXT NOT NULL,
 points INT NOT NULL,
 reverses_id BIGINT UNIQUE REFERENCES reputation_events(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reputation_user ON reputation_events(user_id,lane,talent);
CREATE TABLE IF NOT EXISTS work_reviews (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 escrow_id UUID NOT NULL REFERENCES escrows(id),
 reviewer_id UUID NOT NULL REFERENCES users(id),
 subject_id UUID NOT NULL REFERENCES users(id),
 lane TEXT NOT NULL CHECK(lane IN ('talent','employer')),
 talent TEXT NOT NULL,
 stars INT NOT NULL CHECK(stars BETWEEN 1 AND 5),
 body TEXT NOT NULL CHECK(char_length(body) BETWEEN 1 AND 1000),
 hidden_at TIMESTAMPTZ,
 moderation_reason TEXT,
 moderated_by UUID REFERENCES users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(escrow_id,reviewer_id),
 CHECK(reviewer_id<>subject_id)
);
CREATE OR REPLACE FUNCTION record_work_reputation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category_name TEXT;
BEGIN
 SELECT category INTO category_name FROM hats WHERE id=NEW.hat_id;
 IF NEW.status='secured' AND OLD.status IS DISTINCT FROM NEW.status THEN
  INSERT INTO reputation_events(user_id,lane,talent,source_key,reason,points)
  VALUES(NEW.talent_id,'talent',COALESCE(category_name,''),'funded-talent:'||NEW.id,'Escrow funded',20),
        (NEW.client_id,'employer','','funded-employer:'||NEW.id,'Funded a job',30)
  ON CONFLICT(source_key) DO NOTHING;
 END IF;
 IF NEW.status='refunded' AND OLD.status IS DISTINCT FROM NEW.status THEN
  INSERT INTO reputation_events(user_id,lane,talent,source_key,reason,points,reverses_id)
  SELECT user_id,lane,talent,'refund:'||id,'Funding reward reversed after refund',-points,id
  FROM reputation_events WHERE source_key IN ('funded-talent:'||NEW.id,'funded-employer:'||NEW.id)
  ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS work_reputation ON escrows;
CREATE TRIGGER work_reputation AFTER UPDATE OF status ON escrows FOR EACH ROW EXECUTE FUNCTION record_work_reputation();
CREATE OR REPLACE FUNCTION record_salary_reputation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE agreement employment_agreements%ROWTYPE;
BEGIN
 IF NEW.status='confirmed' AND OLD.status IS DISTINCT FROM NEW.status THEN
  SELECT * INTO agreement FROM employment_agreements WHERE id=NEW.agreement_id;
  INSERT INTO reputation_events(user_id,lane,talent,source_key,reason,points)
  VALUES(agreement.talent_id,'talent',agreement.terms->>'talent','salary-talent:'||NEW.id,'Salary receipt confirmed',30)
  ON CONFLICT(source_key) DO NOTHING;
  IF NEW.received_on<=NEW.due_on THEN
   INSERT INTO reputation_events(user_id,lane,source_key,reason,points)
   VALUES(agreement.employer_id,'employer','salary-employer:'||NEW.id,'Salary confirmed received on time',70)
   ON CONFLICT(source_key) DO NOTHING;
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS salary_reputation ON employment_salary_periods;
CREATE TRIGGER salary_reputation AFTER UPDATE OF status ON employment_salary_periods FOR EACH ROW EXECUTE FUNCTION record_salary_reputation();
COMMIT;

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

BEGIN;
CREATE TABLE IF NOT EXISTS chat_calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_kind TEXT NOT NULL CHECK (thread_kind IN ('bento','associates','employment')),
  thread_id UUID NOT NULL,
  caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  callee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('audio','video')),
  status TEXT NOT NULL DEFAULT 'ringing'
    CHECK (status IN ('ringing','accepted','declined','ended','expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '60 seconds'),
  CHECK (caller_id <> callee_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_calls_active
  ON chat_calls(thread_kind, thread_id) WHERE status IN ('ringing','accepted');
CREATE INDEX IF NOT EXISTS idx_chat_calls_cleanup
  ON chat_calls(expires_at, status);
CREATE TABLE IF NOT EXISTS chat_call_signals (
  id BIGSERIAL PRIMARY KEY,
  call_id UUID NOT NULL REFERENCES chat_calls(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('offer','answer','ice')),
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text) <= 20000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chat_call_signals ON chat_call_signals(call_id, id);
COMMIT;
