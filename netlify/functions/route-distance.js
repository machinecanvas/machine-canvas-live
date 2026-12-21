// Server-only Google Routes lookup for the shop's postcode setup pricing.
// The ROUTES_API key lives on this (main) Netlify site; the shop calls this
// function with a shared secret, so the key never leaves this site and is
// never sent to a browser. Returns the return-journey distance in metres
// from the base postcode to a stop and back.
const crypto = require("crypto");

const BASE = "FY8 2JE, United Kingdom";

function authorised(header) {
  const secret = process.env.ROUTES_PROXY_SECRET || "";
  const given = (header || "").replace(/^Bearer /, "");
  if (secret.length < 32 || given.length !== secret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret));
}

exports.handler = async (event) => {
  const json = (status, body) => ({
    statusCode: status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  if (!authorised(event.headers.authorization)) return json(401, { error: "Unauthorized" });
  const key = (process.env.ROUTES_API || "").trim();
  if (!key) return json(503, { error: "Routing not configured" });

  let lat, lng;
  try {
    ({ lat, lng } = JSON.parse(event.body || "{}"));
  } catch {
    return json(400, { error: "Bad request" });
  }
  // Great Britain bounding box
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 49.8 || lat > 61 || lng < -8.7 || lng > 2) {
    return json(400, { error: "Bad location" });
  }

  const origin = { address: BASE };
  try {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.legs.distanceMeters,routes.legs.duration",
        // The key is website-restricted; identify this site as the caller.
        Referer: "https://machinecanvas-wallandfloorprinting.com/",
      },
      body: JSON.stringify({
        origin,
        destination: origin,
        intermediates: [{ location: { latLng: { latitude: lat, longitude: lng } } }],
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
        routeModifiers: { avoidFerries: true },
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      console.error("route-distance: Routes API", res.status, text.slice(0, 300));
      let reason = "";
      try { const e = JSON.parse(text).error || {}; reason = e.status || ""; if (e.details) reason += " " + (e.details.find((d) => d.reason)?.reason || ""); } catch {}
      return json(502, { error: "Routing unavailable", upstream: res.status, reason: reason.trim() });
    }
    const legs = (await res.json()).routes?.[0]?.legs;
    if (!Array.isArray(legs) || legs.length !== 2 || legs.some((l) => !Number.isSafeInteger(l?.distanceMeters) || l.distanceMeters < 0)) {
      return json(502, { error: "Incomplete route" });
    }
    const metres = legs[0].distanceMeters + legs[1].distanceMeters;
    if (!metres) return json(502, { error: "Empty route" });
    // Driving time both ways, in seconds ("1234s" from the Routes API).
    const seconds = legs.reduce((t, l) => t + (parseInt(String(l.duration || "0"), 10) || 0), 0);
    return json(200, { metres, seconds });
  } catch (e) {
    console.error("route-distance failed", e);
    return json(502, { error: "Routing unavailable" });
  }
};
