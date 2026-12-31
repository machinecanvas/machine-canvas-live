import { expect, it } from "vitest";
import { slotLabel, slotWindow } from "./dates";
import { bookingIsFullDay, formatHours, isFullDay, isMultiVisit, occupiedSlots, printHours } from "./duration";

it("reserves the full day once printing and set-up won't fit one slot", () => {
  expect(isFullDay(15)).toBe(false); // 3 h + 2 h = the 5-hour slot
  expect(isFullDay(15.1)).toBe(true);
  expect(isFullDay(32)).toBe(true);
  expect(bookingIsFullDay({ slot: "morning", width_cm: "800", height_cm: "400" })).toBe(true); // numerics can arrive as strings
  expect(isMultiVisit(40)).toBe(false);
  expect(isMultiVisit(41)).toBe(true);
});

it("shows print time to the nearest half hour", () => {
  expect(formatHours(printHours(32))).toBe("6½");
  expect(formatHours(printHours(20))).toBe("4");
});

it("runs a full day from 07:00 to 18:00 UK time", () => {
  const { start, end } = slotWindow("2027-01-05", "morning", true);
  expect([start.toISOString(), end.toISOString()]).toEqual(["2027-01-05T07:00:00.000Z", "2027-01-05T18:00:00.000Z"]);
  expect(slotLabel("morning", true)).toBe("Full day");
});

it("runs a night into the next morning and keeps the time around it free", () => {
  const { start, end } = slotWindow("2027-06-30", "night");
  expect([start.toISOString(), end.toISOString()]).toEqual(["2027-06-30T18:00:00.000Z", "2027-07-01T04:00:00.000Z"]);
  expect(bookingIsFullDay({ slot: "night", width_cm: 800, height_cm: 400 })).toBe(false);
  expect(occupiedSlots("2027-06-30", "night", false)).toEqual(["2027-06-30:night", "2027-06-30:evening", "2027-07-01:morning"]);
});
