import "server-only";
import { HOLIDAYS, WEEKLY_BLOCKS, type Slot } from "@/config";

const GOV_UK = "https://www.gov.uk/bank-holidays.json";

/** Bank holiday dates for England and Wales, from GOV.UK (cached daily), plus the fallback list. */
export async function holidayDates(): Promise<Set<string>> {
  const dates = new Set(HOLIDAYS);
  try {
    const res = await fetch(GOV_UK, { next: { revalidate: 86400 }, signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = (await res.json()) as { "england-and-wales"?: { events?: { date?: string }[] } };
      for (const e of data["england-and-wales"]?.events ?? []) if (e.date && /^\d{4}-\d{2}-\d{2}$/.test(e.date)) dates.add(e.date);
    }
  } catch {
    // Offline or slow: the fallback list still applies.
  }
  return dates;
}

/** Slots blocked every week on this date's weekday. */
export function weeklyBlockedSlots(date: string): Slot[] {
  return WEEKLY_BLOCKS[new Date(`${date}T12:00:00Z`).getUTCDay()] ?? [];
}
