-- Additive fields. Project and customer files stay in the private custom-uploads bucket.
alter table public.bookings
  add column if not exists placement jsonb,
  add column if not exists sms_claimed_at timestamptz,
  add column if not exists sms_sid text;
