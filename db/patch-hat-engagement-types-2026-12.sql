BEGIN;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS engagement_status TEXT NOT NULL DEFAULT 'Talent';
ALTER TABLE hats ADD COLUMN IF NOT EXISTS engagement_type TEXT NOT NULL DEFAULT 'Paid Booking';
ALTER TABLE hats ADD COLUMN IF NOT EXISTS engagement_niche TEXT;
ALTER TABLE hats ADD COLUMN IF NOT EXISTS engagement_fields JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE hats DROP CONSTRAINT IF EXISTS hats_engagement_status_check;
ALTER TABLE hats ADD CONSTRAINT hats_engagement_status_check
  CHECK (engagement_status IN ('Talent','Client'));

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
ALTER TABLE hats ADD CONSTRAINT hats_engagement_niche_length_check
  CHECK (engagement_niche IS NULL OR char_length(engagement_niche) <= 160);
COMMIT;
