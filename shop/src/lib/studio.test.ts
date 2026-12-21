import { it, expect, vi } from "vitest";
import { slotWindow, slotLabel } from "./dates";
import { plane, initialCorners, validPlane } from "./perspective";
import { PlacementSchema } from "./placement";
import { targetPixels } from "./print-png";
import { ownerMessage, sendOwnerSms } from "./sms";
import type { Booking } from "./types";
vi.mock("server-only", () => ({}));
vi.mock("./supabase/admin", () => ({ supabaseAdmin: vi.fn() }));

it("maps coordinates correctly on a wall and on a receding floor", () => {
  for (const floor of [true, false]) {
    const corners = initialCorners(floor);
    const m = plane(corners);
    expect(validPlane(corners)).toBe(true);
    for (const [u, v] of [
      [0, 0],
      [0.12, 0.74],
      [1, 1],
      [0.5, 0.5],
    ]) {
      const pt = m.project(u, v);
      const back = m.unproject(pt.x, pt.y);
      expect(back.x).toBeCloseTo(u, 7);
      expect(back.y).toBeCloseTo(v, 7);
    }
    corners[0] = corners[2];
    expect(validPlane(corners)).toBe(false);
  }
});
it("uses UK installation hours through British Summer Time", () => {
  expect(slotLabel("morning")).toBe("Morning");
  expect(slotLabel("evening")).toBe("Afternoon");
  expect(slotWindow("2027-06-01", "morning").start.toISOString()).toContain("T06:00:");
  expect(slotWindow("2027-12-01", "evening").end.toISOString()).toContain("T18:00:");
});
it("requires a private proof path and positive measurements", () => {
  const placement = {
    proof: "pending/12345678-1234-1234-1234-123456789abc.jpg",
    surfaceWidth: 320,
    surfaceHeight: 220,
    left: 45,
    top: 15,
  };
  expect(PlacementSchema.safeParse(placement).success).toBe(true);
  expect(PlacementSchema.safeParse({ ...placement, left: -1 }).success).toBe(false);
  expect(PlacementSchema.safeParse({ ...placement, proof: "https://example.org/a.jpg" }).success).toBe(false);
  expect(targetPixels(150, 100)).toBe(5906);
});
it("sends the owner the date, time, cost, address, phone and picture, but never the customer email", async () => {
  const b = {
    id: "12345678-abcdef",
    date: "2027-02-01",
    slot: "evening",
    category: "floor",
    width_cm: 150,
    height_cm: 200,
    install_address: "1 Example Street\nM1 1AE",
    customer_email: "contact@example.org",
    customer_name: "Sam Example",
    customer_phone: "07700 900123",
    amount_pence: 38020,
    status: "held",
  } as Booking;
  expect(ownerMessage(b)).toContain("Afternoon");
  expect(ownerMessage(b)).toContain("Address: 1 Example Street, M1 1AE");
  expect(ownerMessage(b)).toContain("Phone: 07700 900123");
  expect(ownerMessage(b)).toContain("Cost: £380.20 paid");
  expect(ownerMessage(b)).not.toMatch(/contact@|https:/);
  expect(ownerMessage(b, null, "Manchester")).toContain("1 Example Street, Manchester, M1 1AE");
  const withArt = ownerMessage(b, "https://files.example/art.png?token=x");
  expect(withArt).toContain("https://files.example/art.png?token=x");
  expect(withArt).not.toMatch(/contact@/);
  await sendOwnerSms(b);
  await sendOwnerSms({ ...b, status: "paid", sms_sid: "SM123" });
});
