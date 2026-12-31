import { BOOKING, SLOTS, type Slot } from "@/config";

// All booking dates are plain "YYYY-MM-DD" strings in UK local time.

const TZ = BOOKING.TIMEZONE;

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_RE = /^\d{4}-\d{2}$/;

/** Today's date in the business timezone. */
export function todayLocal(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysInMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** First bookable date (today + notice period) and last bookable date. */
export function bookableRange(now = new Date(), express = false): { first: string; last: string } {
  const today = todayLocal(now);
  const notice = express ? BOOKING.EXPRESS_NOTICE_DAYS : BOOKING.NOTICE_DAYS;
  return { first: addDays(today, notice + 1), last: addDays(today, BOOKING.MAX_DAYS_AHEAD) };
}

export function isBookableDate(date: string, now = new Date(), express = false): boolean {
  if (!DATE_RE.test(date)) return false;
  const { first, last } = bookableRange(now, express);
  return date >= first && date <= last;
}

/** Bookable only with Express turnaround (inside the standard notice period). */
export function isExpressOnlyDate(date: string, now = new Date()): boolean {
  return isBookableDate(date, now, true) && !isBookableDate(date, now);
}

/** Offset in minutes of the business timezone from UTC at the given instant. */
function tzOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** Convert a UK wall-clock date + "HH:MM" to a UTC Date. */
export function localToUtc(date: string, time: string): Date {
  const naive = new Date(`${date}T${time}:00Z`);
  const offset = tzOffsetMinutes(naive);
  return new Date(naive.getTime() - offset * 60000);
}

/** Start and end of a booking. A full day runs from the morning start to the afternoon end; a night ends the next morning. */
export function slotWindow(date: string, slot: Slot, fullDay = false): { start: Date; end: Date } {
  if (fullDay) return { start: localToUtc(date, SLOTS.morning.start), end: localToUtc(date, SLOTS.evening.end) };
  const { start, end } = SLOTS[slot];
  return { start: localToUtc(date, start), end: localToUtc(end < start ? addDays(date, 1) : date, end) };
}

export function formatLongDate(date: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

export function slotLabel(slot: Slot, fullDay = false): string {
  if (slot === "night") return `${SLOTS.night.label} (${SLOTS.night.start} to ${SLOTS.night.end} the next morning)`;
  return fullDay ? "Full day" : SLOTS[slot].label;
}
