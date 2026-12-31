-- Night installations: let bookings and block-out dates use the "night" slot.
-- Run this in Supabase (SQL Editor) before deploying the version that offers nights.
-- Only widens what is allowed, so existing bookings are untouched. Safe to re-run.
alter table public.bookings drop constraint if exists bookings_slot_check;
alter table public.bookings add constraint bookings_slot_check check (slot in ('morning', 'evening', 'night'));

alter table public.blockouts drop constraint if exists blockouts_slot_check;
alter table public.blockouts add constraint blockouts_slot_check check (slot in ('morning', 'evening', 'night'));
