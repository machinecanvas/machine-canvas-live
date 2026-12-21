import "server-only";
import { DRIVING, PRICING } from "@/config";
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
  const parish = typeof result.parish === "string" && !/unparished/i.test(result.parish) ? result.parish : "";
  const town = (parish || (typeof result.admin_district === "string" ? result.admin_district : "")).replace(/^Saint /, "St ");
  return { town, location: { latLng: { latitude: result.latitude, longitude: result.longitude } } };
}

async function returnMetres(code: string) {
  if (code === BASE) return { metres: 0, seconds: 0, town: "St Annes" };
  const { town, ...stop } = await postcodePoint(code);
  return { town, ...(await routeMetres(stop)) };
}

async function routeMetres(stop: Stop) {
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
  const { metres, seconds } = await res.json();
  if (!Number.isSafeInteger(metres) || metres <= 0) throw new Error("Empty route");
  return { metres, seconds: driveSeconds(metres, seconds) };
}

type Stop = Omit<Awaited<ReturnType<typeof postcodePoint>>, "town">;

async function directMetres(key: string, stop: Stop) {
  const origin = { address: BASE + ", United Kingdom" };
  const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "routes.legs.distanceMeters,routes.legs.duration",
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
  const seconds = legs.reduce((t: number, l: { duration?: string }) => t + (parseInt(String(l.duration || "0"), 10) || 0), 0);
  return { metres, seconds: driveSeconds(metres, seconds) };
}

/** Driving time in seconds; estimated from distance if the route gave none. */
function driveSeconds(metres: number, seconds: unknown) {
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0) return seconds;
  return metres / (DRIVING.FALLBACK_MPH * 1609.344 / 3600);
}

/** Driver time there and back, rounded to whole pounds. */
export function drivingPence(seconds: number) {
  return Math.round((seconds / 3600) * DRIVING.PENCE_PER_HOUR / 100) * 100;
}

// Return only combined setup prices and the retail finish rate.
export async function setupFor(postcode: string): Promise<Setup> {
  const code = normalisePostcode(postcode);
  if (!code) throw new Error("Invalid postcode");
  const { metres, seconds, town } = await returnMetres(code);
  // Fuel plus driving time, both ways.
  const adjustment = roundJourney(metres, PENCE_PER_MILE) + drivingPence(seconds);
  return {
    standard: PRICING.SETUP * 100 + adjustment,
    first: PRICING.NEW_CUSTOMER ? PRICING.NEW_CUSTOMER.SETUP * 100 + adjustment : null,
    lacquerRate: LACQUER_PENCE,
    perM2: true,
    ...(town ? { town } : {}),
  };
}

/** Town or district for a postcode, for the owner's alert. Empty if the lookup fails. */
export async function townFor(postcode: string): Promise<string> {
  const code = normalisePostcode(postcode);
  if (!code) return "";
  if (code === BASE) return "St Annes";
  return (await postcodePoint(code).catch(() => null))?.town ?? "";
}
