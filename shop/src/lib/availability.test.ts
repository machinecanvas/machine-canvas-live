import { beforeEach, expect, it, vi } from "vitest";
import { isSlotAvailable, monthAvailability } from "./availability";
import { addDays, localToUtc, todayLocal } from "./dates";

const state = vi.hoisted(() => ({ bookings: [] as unknown[], blockouts: [] as unknown[], busy: [] as { start: Date; end: Date }[] }));
vi.mock("server-only", () => ({}));
vi.mock("./gcal", () => ({ busyIntervals: async () => state.busy }));
vi.mock("./holidays", async (orig) => ({ ...(await orig<typeof import("./holidays")>()), holidayDates: async () => new Set() }));
vi.mock("./supabase/admin", () => ({
  supabaseAdmin: () => ({
    from: (table: "bookings" | "blockouts") => {
      const result = { data: state[table], error: null };
      const q = { select: () => q, gte: () => q, lte: () => q, in: () => q, then: (ok: (r: unknown) => unknown) => Promise.resolve(result).then(ok) };
      return q;
    },
  }),
}));

const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const next = (day: number) => {
  let d = addDays(todayLocal(), 10);
  while (weekday(d) !== day) d = addDays(d, 1);
  return d;
};
const TUE = next(2);
const day = async (d: string) => (await monthAvailability(d.slice(0, 7))).find((x) => x.date === d)!;

beforeEach(() => {
  state.bookings = [];
  state.blockouts = [];
  state.busy = [];
});

it("a full-day booking takes the morning and the afternoon", async () => {
  state.bookings = [{ date: TUE, slot: "morning", status: "paid", hold_expires_at: null, width_cm: 800, height_cm: 400 }];
  expect(await day(TUE)).toMatchObject({ slots: { morning: "unavailable", evening: "unavailable" }, fullDay: "unavailable" });
});

it("a half-day booking leaves the other half free but not the full day", async () => {
  state.bookings = [{ date: TUE, slot: "morning", status: "paid", hold_expires_at: null, width_cm: 200, height_cm: 100 }];
  expect(await day(TUE)).toMatchObject({ slots: { morning: "unavailable", evening: "available" }, fullDay: "unavailable" });
  expect(await isSlotAvailable(TUE, "evening")).toBe(true);
  expect(await isSlotAvailable(TUE, "morning", false, true)).toBe(false);
});

it("offers a full day only when the whole day is free, including the gap between slots", async () => {
  expect(await isSlotAvailable(TUE, "morning", false, true)).toBe(true);
  expect((await day(next(1))).fullDay).toBe("unavailable"); // Monday mornings are kept free
  state.busy = [{ start: localToUtc(TUE, "12:15"), end: localToUtc(TUE, "12:45") }];
  expect(await day(TUE)).toMatchObject({ slots: { morning: "available", evening: "available" }, fullDay: "unavailable" });
});

it("a night takes the afternoon before and the morning after, but not that morning", async () => {
  const MON = next(1);
  const after = addDays(MON, 1);
  expect((await day(MON)).slots.night).toBe("available");
  state.bookings = [{ date: MON, slot: "night", status: "paid", hold_expires_at: null, width_cm: 800, height_cm: 400 }];
  expect((await day(MON)).slots).toMatchObject({ evening: "unavailable", night: "unavailable" });
  expect(await day(after)).toMatchObject({ slots: { morning: "unavailable", evening: "available" }, fullDay: "unavailable" });
});

it("doesn't offer a night when the next morning is kept free, or either side is booked", async () => {
  expect((await day(TUE)).slots.night).toBe("unavailable"); // Wednesday mornings are kept free
  const MON = next(1);
  const small = { status: "paid", hold_expires_at: null, width_cm: 100, height_cm: 100 };
  state.bookings = [{ ...small, date: MON, slot: "evening" }];
  expect((await day(MON)).slots.night).toBe("unavailable");
  state.bookings = [{ ...small, date: addDays(MON, 1), slot: "morning" }];
  expect((await day(MON)).slots.night).toBe("unavailable");
});
