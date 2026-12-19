import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { normalisePostcode } from "@/lib/installation";
import { setupFor } from "@/lib/setup";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const code = typeof body?.postcode === "string" && body.postcode.length <= 10 && normalisePostcode(body.postcode);
  if (!code) return NextResponse.json({ error: "Invalid postcode" }, { status: 400 });
  if (!(await rateLimit("setup", 30, 600))) return NextResponse.json({ error: "Please try again later" }, { status: 429 });
  try {
    return NextResponse.json({ setup: await setupFor(code) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not confirm postcode" }, { status: 503 });
  }
}
