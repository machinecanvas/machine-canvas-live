import type { Config } from "@netlify/functions";

// Replaces Vercel Cron. Releases lapsed slot holds and expires their Stripe
// sessions every 10 minutes by calling the shop's protected cron route.
export default async () => {
  const site = process.env.URL ?? process.env.SITE_URL;
  const secret = process.env.CRON_SECRET;
  if (!site || !secret) {
    console.error("expire-holds: missing URL or CRON_SECRET");
    return;
  }
  const res = await fetch(site.replace(/\/$/, "") + "/shop/api/cron/expire-holds", {
    headers: { Authorization: "Bearer " + secret },
    signal: AbortSignal.timeout(20000),
  });
  console.log("expire-holds", res.status, await res.text());
};

export const config: Config = { schedule: "*/10 * * * *" };
