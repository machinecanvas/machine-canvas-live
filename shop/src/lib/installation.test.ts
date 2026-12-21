import { afterEach, describe, it, expect, vi } from "vitest";
import { normalisePostcode, roundJourney, installationPrice } from "./installation";
import { setupFor } from "./setup";
import { quote } from "./pricing";

vi.mock("server-only", () => ({}));
vi.mock("@/config", async (orig) => ({
  ...(await orig<typeof import("@/config")>()),
  // Legacy offer rates so these tests keep covering the new-customer discount path.
  PRICING: { SETUP: 197, PREP_PER_M2: 0, PER_M2: 97, NEW_CUSTOMER: { SETUP: 150, PER_M2: 50 } },
}));

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function route(legs: number[]) {
  vi.stubEnv("GOOGLE_ROUTES_API_KEY", "test");
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ result: { postcode: "M1 1AE", country: "England", latitude: 53.48, longitude: -2.23 } }))
    .mockResolvedValueOnce(Response.json({ routes: [{ legs: legs.map(distanceMeters => ({ distanceMeters, duration: "3600s" })) }] }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

describe("installation prices", () => {
  it("normalises an installation postcode and rejects incomplete input", () => {
    expect(normalisePostcode(" fy82je ")).toBe("FY8 2JE");
    expect(normalisePostcode("SW1A 1AA")).toBe("SW1A 1AA");
    expect(normalisePostcode("M1")).toBe("");
    expect(normalisePostcode("M1 1AE\nFY82JE")).toBe("");
  });
  it("rounds the entire return journey once", () => {
    expect(roundJourney(160934.4, 200 * 4.54609 / 25)).toBe(3600);
    expect(roundJourney(1609.344 * 2, 36.37)).toBe(100);
    expect(() => roundJourney(NaN, 36)).toThrow();
  });
  it("combines both road legs and 2 h of driving (£25/h) into setup for both rates", async () => {
    const f = route([80000, 83000]);
    const setup = await setupFor("M11AE");
    expect(setup).toEqual({standard:28400,first:23700,lacquerRate:1440,perM2:true});
    const body = JSON.parse(f.mock.calls[1][1].body);
    expect(body.origin).toEqual(body.destination);
    expect(body.intermediates).toHaveLength(1);
    expect(body.travelMode).toBe("DRIVE");
    expect(f.mock.calls[1][1].headers["X-Goog-FieldMask"]).toContain("routes.legs.duration");
    const plain = installationPrice(quote(150,200),setup,false);
    expect(plain.standard.pricePence).toBe(57500);
    expect(plain.first?.pricePence).toBe(38700);
    const sealed = installationPrice(quote(150,200),setup,true);
    expect(sealed.coat).toBe(4320);
    expect(sealed.standard.pricePence).toBe(61820);
    expect(sealed.first?.pricePence).toBe(43020);
  });
  it("charges no mileage at the base and rounds fractional areas to pennies", async () => {
    vi.stubEnv("GOOGLE_ROUTES_API_KEY","test");
    const setup = await setupFor("fy82je");
    expect(setup.standard).toBe(19700);
    expect(installationPrice(quote(123,456),setup,true).coat).toBe(8077);
  });
  it("never substitutes zero on a missing key, unknown postcode or incomplete route", async () => {
    vi.stubEnv("GOOGLE_ROUTES_API_KEY","");
    await expect(setupFor("M11AE")).rejects.toThrow();
    route([1000]);
    await expect(setupFor("M11AE")).rejects.toThrow();
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(null,{status:404})));
    await expect(setupFor("ZZ99 9ZZ")).rejects.toThrow();
  });
});

describe("driving time", () => {
  it("charges £25 per hour there and back, rounded to whole pounds", async () => {
    const { drivingPence } = await import("./setup");
    expect(drivingPence(7200)).toBe(5000); // 2 h
    expect(drivingPence(5400)).toBe(3800); // 1.5 h = £37.50 → £38
    expect(drivingPence(0)).toBe(0);
  });
});
