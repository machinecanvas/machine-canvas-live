import { DURATION, SLOTS, type Slot } from "@/config";
import { addDays } from "@/lib/dates";

const hour = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3)) / 60;
const HALF_DAY_HOURS = hour(SLOTS.morning.end) - hour(SLOTS.morning.start);
const FULL_DAY_HOURS = hour(SLOTS.evening.end) - hour(SLOTS.morning.start);
const NIGHT_HOURS = hour(SLOTS.night.end) + 24 - hour(SLOTS.night.start);

/** Hours of printing at the printer's normal speed. */
export function printHours(areaM2: number): number {
  return areaM2 / DURATION.PRINT_M2_PER_HOUR;
}

const jobHours = (areaM2: number) => printHours(areaM2) + DURATION.SETUP_HOURS;

/** Too big for a morning or afternoon slot, so a daytime job takes the whole day. */
export function isFullDay(areaM2: number): boolean {
  return jobHours(areaM2) > HALF_DAY_HOURS;
}

/** May not fit one full day or night. The first visit is booked online; the rest is agreed with the customer. */
export function isMultiVisit(areaM2: number): boolean {
  return jobHours(areaM2) > Math.min(FULL_DAY_HOURS, NIGHT_HOURS);
}

type Stored = { slot: string; width_cm: number | string; height_cm: number | string };

/** Whether a stored booking takes the whole day, from its print size. Night jobs never do. */
export function bookingIsFullDay(b: Stored): boolean {
  return b.slot !== "night" && isFullDay((Number(b.width_cm) * Number(b.height_cm)) / 10000);
}

/**
 * Every "date:slot" a booking uses up. A full day takes the morning and the
 * afternoon. A night also takes the afternoon before and the morning after,
 * so nobody works straight through. Two bookings clash if they share one.
 */
export function occupiedSlots(date: string, slot: Slot, fullDay: boolean): string[] {
  if (slot === "night") return [`${date}:night`, `${date}:evening`, `${addDays(date, 1)}:morning`];
  return fullDay ? [`${date}:morning`, `${date}:evening`] : [`${date}:${slot}`];
}

/** "3", "6½": to the nearest half hour. */
export function formatHours(hours: number): string {
  const halves = Math.max(1, Math.round(hours * 2));
  return `${Math.floor(halves / 2) || ""}${halves % 2 ? "½" : ""}`;
}
