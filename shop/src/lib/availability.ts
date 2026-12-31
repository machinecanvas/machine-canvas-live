import "server-only";
import { SLOTS, type Slot } from "@/config";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { busyIntervals } from "@/lib/gcal";
import { holidayDates, weeklyBlockedSlots } from "@/lib/holidays";
import { addDays, bookableRange, daysInMonth, isBookableDate, isExpressOnlyDate, localToUtc, slotWindow } from "@/lib/dates";
import { bookingIsFullDay, occupiedSlots } from "@/lib/duration";
import type { DayAvailability, SlotState } from "@/lib/types";

const SLOT_KEYS = Object.keys(SLOTS) as Slot[];

/**
 * Availability for every day in a month ("YYYY-MM"). A slot is free when it is
 * bookable (past the notice period, not a bank holiday), not blocked out
 * (one-off blockouts or the weekly blocks in config), not used up by a live
 * booking (paid, or held with an unexpired hold) and does not overlap a busy
 * event in the Google Calendar. A full day needs the morning, the afternoon and
 * the gap between them free. A night needs the afternoon before and the morning
 * after free too.
 */
export async function monthAvailability(month: string): Promise<DayAvailability[]> {
  const days = daysInMonth(month);
  // Nights run into the next day, so look one day either side of the month.
  const before = addDays(days[0], -1);
  const after = addDays(days[days.length - 1], 1);
  const db = supabaseAdmin();

  const [bookings, blockouts, busy, holidays] = await Promise.all([
    db.from("bookings").select("date, slot, status, hold_expires_at, width_cm, height_cm").gte("date", before).lte("date", after).in("status", ["held", "paid"]),
    db.from("blockouts").select("date, slot").gte("date", before).lte("date", after),
    busyIntervals(localToUtc(before, "00:00"), localToUtc(after, "23:59")),
    holidayDates(),
  ]);
  if (bookings.error) throw bookings.error;
  if (blockouts.error) throw blockouts.error;

  const now = Date.now();
  const taken = new Set<string>();
  for (const b of bookings.data) {
    const live = b.status === "paid" || (b.hold_expires_at && new Date(b.hold_expires_at).getTime() > now);
    if (live) for (const s of occupiedSlots(b.date, b.slot as Slot, bookingIsFullDay(b))) taken.add(s);
  }
  for (const b of blockouts.data) {
    for (const s of b.slot ? [b.slot as Slot] : SLOT_KEYS) taken.add(`${b.date}:${s}`);
  }

  const clashes = ({ start, end }: { start: Date; end: Date }) => busy.some((i) => i.start < end && i.end > start);
  const free = (date: string, slot: Slot) =>
    !holidays.has(date) && !weeklyBlockedSlots(date).includes(slot) && !taken.has(`${date}:${slot}`) && !clashes(slotWindow(date, slot));

  return days.map((date) => {
    // Includes Express-only dates; the calendar and checkout only allow those with Express.
    const bookable = isBookableDate(date, new Date(), true) && !holidays.has(date);
    const state = (ok: boolean) => (bookable && ok ? "available" : "unavailable") as SlotState;
    const morning = free(date, "morning");
    const evening = free(date, "evening");
    return {
      date,
      bookable,
      expressOnly: isExpressOnlyDate(date),
      slots: {
        morning: state(morning),
        evening: state(evening),
        night: state(evening && free(date, "night") && free(addDays(date, 1), "morning")),
      },
      fullDay: state(morning && evening && !clashes(slotWindow(date, "morning", true))),
    };
  });
}

export async function isSlotAvailable(date: string, slot: Slot, express = false, fullDay = false): Promise<boolean> {
  if (!isBookableDate(date, new Date(), express)) return false;
  const month = date.slice(0, 7);
  const day = (await monthAvailability(month)).find((d) => d.date === date);
  return (fullDay ? day?.fullDay : day?.slots[slot]) === "available";
}

export { bookableRange };
