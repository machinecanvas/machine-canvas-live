import { describe, expect, it } from "vitest";
import { buildIcs } from "./ics";

describe("buildIcs", () => {
  it("builds a valid VEVENT with UTC times and escaped text", () => {
    const ics = buildIcs({
      uid: "abc@machinecanvas",
      start: new Date("2026-10-05T08:00:00Z"),
      end: new Date("2026-10-05T12:00:00Z"),
      summary: "Wall print, installation",
      description: "Line one\nLine two",
      location: "1 High St; Lytham",
      organizerEmail: "info@example.com",
    });
    expect(ics).toContain("DTSTART:20261005T080000Z");
    expect(ics).toContain("DTEND:20261005T120000Z");
    expect(ics).toContain("SUMMARY:Wall print\\, installation");
    expect(ics).toContain("DESCRIPTION:Line one\\nLine two");
    expect(ics).toContain("LOCATION:1 High St\; Lytham");
    expect(ics.split("\r\n").every((l) => l.length <= 75)).toBe(true);
  });
});

it("keeps provisional hours out of the customer's date reminder", () => {
  const reminder = buildIcs({
    uid: "installation",
    dateOnly: "2027-05-04",
    start: new Date("2027-05-04T06:00Z"),
    end: new Date("2027-05-04T11:00Z"),
    summary: "Morning · Wall installation",
    description: "Start time to be confirmed",
    location: "Lytham",
    organizerEmail: "test@example.org",
  });
  expect(reminder).toContain("DTSTART;VALUE=DATE:20270504");
  expect(reminder).toContain("TRANSP:TRANSPARENT");
  expect(reminder).not.toMatch(/DTSTART:|DTEND:/);
});
