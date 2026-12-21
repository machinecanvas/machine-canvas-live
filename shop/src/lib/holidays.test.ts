import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { weeklyBlockedSlots } from "./holidays";

describe("weekly blocks", () => {
  it("blocks Monday, Wednesday and Friday mornings only", () => {
    expect(weeklyBlockedSlots("2026-12-21")).toEqual(["morning"]); // Monday
    expect(weeklyBlockedSlots("2026-12-22")).toEqual([]); // Tuesday
    expect(weeklyBlockedSlots("2026-12-23")).toEqual(["morning"]); // Wednesday
    expect(weeklyBlockedSlots("2026-12-24")).toEqual([]); // Thursday
    expect(weeklyBlockedSlots("2027-01-08")).toEqual(["morning"]); // Friday
    expect(weeklyBlockedSlots("2027-01-09")).toEqual([]); // Saturday
  });
});
