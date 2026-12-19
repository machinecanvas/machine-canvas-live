import "server-only";
import { PRICING } from "@/config";
import { normalisePostcode, roundJourney, type Setup } from "./installation";

// Central St Annes (station). No private address is stored or sent to the browser.
const BASE = "FY8 2JE";
const PENCE_PER_MILE = 200 * 4.54609 / 25; // pence/litre × litres/imperial gallon ÷ mpg
const LACQUER_PENCE = Math.round(7199 / 10 * 2); // one sprayed coat, 10 m²/L, 100% markup

async function postcodePoint(code: string) {
  const res = await fetch("https://api.postcodes.io/postcodes/" + encodeURIComponent(code), {
    signal: AbortSignal.timeout(4500), cache: "no-store",
  });
  if (!res.ok) throw new Error("Postcode lookup unavailable");
  const { result } = await res.json();
  if (!result || typeof result.postcode !== "string" || normalisePostcode(result.postcode) !== code ||
      !["England", "Scotland", "Wales"].includes(result.country) ||
      !Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) {
    throw new Error("Unknown or unsupported postcode");
  }
  return { location: { latLng: { latitude: result.latitude, longitude: result.longitude } } };
}

async function returnMetres(code: string) {
  if (code === BASE) return 0;
  const stop = await postcodePoint(code);
  const key = process.env.ROUTES_API?.trim() || process.env.GOOGLE_ROUTES_API_KEY?.trim();
  if (key) return directMetres(key, stop);
  // Otherwise ask the main site's route-distance function, which holds the key.
  const proxy = process.env.ROUTES_PROXY_URL?.trim();
  const secret = process.env.ROUTES_PROXY_SECRET?.trim();
  if (!proxy || !secret) throw new Error("Missing Google Routes configuration");
  const res = await fetch(proxy, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
    body: JSON.stringify({ lat: stop.location.latLng.latitude, lng: stop.location.latLng.longitude }),
  });
  if (!res.ok) throw new Error("Routing unavailable");
  const { metres } = await res.json();
  if (!Number.isSafeInteger(metres) || metres <= 0) throw new Error("Empty route");
  return metres;
}

type Stop = Awaited<ReturnType<typeof postcodePoint>>;

async function directMetres(key: string, stop: Stop) {
  const origin = { address: BASE + ", United Kingdom" };
  const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "routes.legs.distanceMeters",
    },
    body: JSON.stringify({
      origin, destination: origin, intermediates: [stop],
      travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE",
      routeModifiers: { avoidFerries: true },
    }),
  });
  if (!response.ok) throw new Error("Routing unavailable");
  const legs = (await response.json()).routes?.[0]?.legs;
  if (!Array.isArray(legs) || legs.length !== 2 ||
      legs.some(leg => !Number.isSafeInteger(leg?.distanceMeters) || leg.distanceMeters < 0)) {
    throw new Error("Incomplete route");
  }
  const metres = legs[0].distanceMeters + legs[1].distanceMeters;
  if (!metres) throw new Error("Empty route");
  return metres;
}

// Combined setup prices (travel included), plus the travel part for display.
export async function setupFor(postcode: string): Promise<Setup> {
  const code = normalisePostcode(postcode);
  if (!code) throw new Error("Invalid postcode");
  const metres = await returnMetres(code);
  const adjustment = roundJourney(metres, PENCE_PER_MILE);
  return {
    standard: PRICING.SETUP * 100 + adjustment,
    first: PRICING.NEW_CUSTOMER ? PRICING.NEW_CUSTOMER.SETUP * 100 + adjustment : null,
    lacquerRate: LACQUER_PENCE,
    perM2: true,
    travel: adjustment,
    miles: Math.round(metres / 1609.344),
  };
}
