import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import { formatLongDate, slotLabel } from "./dates";
import { SLOTS } from "@/config";
import { bookingIsFullDay } from "./duration";
import { formatGBP } from "./pricing";
import { signedDownloadUrl } from "./uploads";
import { townFor } from "./setup";
import type { Booking } from "./types";

export function ownerMessage(b: Booking, artworkUrl?: string | null, town?: string) {
  const slot = bookingIsFullDay(b)
    ? { label: slotLabel("morning", true), start: SLOTS.morning.start, end: SLOTS.evening.end }
    : b.slot in SLOTS ? SLOTS[b.slot as keyof typeof SLOTS] : null;
  const extras = [
    b.size_label?.includes("Protective lacquer") && "lacquer",
    b.size_label?.includes("Exterior weatherproofing") && "weatherproofing",
    b.size_label?.includes("Express turnaround") && "EXPRESS",
    b.size_label?.includes("Full design service") && "design service",
  ].filter(Boolean);
  const address = b.install_address.split("\n").map((l) => l.trim()).filter(Boolean);
  if (town && !address.some((l) => l.toLowerCase().includes(town.toLowerCase()))) address.splice(-1, 0, town);
  return [
    `NEW BOOKING - PAID ${formatGBP(b.amount_pence)}`,
    `Ref ${b.id.slice(0, 8).toUpperCase()}`,
    "",
    `Date: ${formatLongDate(b.date)}`,
    `Time: ${slot ? `${slot.label} ${slot.start}-${slot.end}` : slotLabel(b.slot)}`,
    "",
    `Name: ${b.customer_name ?? ""}`.trimEnd(),
    `Phone: ${b.customer_phone ?? ""}`.trimEnd(),
    `Address: ${address.join(", ")}`,
    "",
    `Job: ${b.category} ${Number(b.width_cm)} x ${Number(b.height_cm)} cm${extras.length ? " + " + extras.join(" + ") : ""}`,
    `Cost: ${formatGBP(b.amount_pence)} paid`,
    "",
    artworkUrl ? "Picture (link works 7 days):\n" + artworkUrl : "Picture: see the booking email.",
  ].join("\n");
}

// Claim before sending so concurrent Stripe deliveries cannot both send an SMS.
export async function sendOwnerSms(b: Booking) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM_NUMBER: from, OWNER_SMS_TO: to } = process.env;
  const { WHATSAPP_PHONE: waPhone, WHATSAPP_APIKEY: waKey } = process.env;
  if (b.status !== "paid" || b.sms_sid) return;
  const useWhatsApp = !!(waPhone && waKey);
  if (!useWhatsApp && (!sid || !token || !to || !from)) throw Error("Missing owner notification configuration");
  const db = supabaseAdmin();
  const now = new Date().toISOString();
  const stale = new Date(Date.now() - 120000).toISOString();
  const { data, error } = await db
    .from("bookings")
    .update({ sms_claimed_at: now })
    .eq("id", b.id)
    .eq("status", "paid")
    .is("sms_sid", null)
    .or("sms_claimed_at.is.null,sms_claimed_at.lt." + stale)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  let messageId: string;
  try {
    // The customer's original artwork only (never the room photo), as a private 7-day download link.
    const artwork = b.custom_upload_path ? await signedDownloadUrl(b.custom_upload_path).catch(() => null) : null;
    const town = await townFor(b.install_address.split("\n").at(-1) ?? "");
    const text = ownerMessage(b, artwork, town);
    if (useWhatsApp) {
      // Free personal WhatsApp alert via CallMeBot (callmebot.com).
      const url = "https://api.callmebot.com/whatsapp.php?" + new URLSearchParams({ phone: waPhone!, text, apikey: waKey! });
      const wa = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const body = await wa.text();
      if (!wa.ok || /error|invalid|not authori/i.test(body)) throw Error("Owner WhatsApp failed (" + wa.status + ")");
      messageId = "whatsapp:" + now;
    } else {
    const response = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + encodeURIComponent(sid!) + "/Messages.json", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: "Basic " + Buffer.from(sid! + ":" + token!).toString("base64") },
      body: new URLSearchParams({ To: to!, From: from!, Body: text }),
    });
    if (!response.ok) throw Error("Owner notification failed (" + response.status + ")");
    messageId = (await response.json()).sid;
    if (!messageId) throw Error("Missing SMS receipt");
    }
  } catch (e) {
    await db.from("bookings").update({ sms_claimed_at: null }).eq("id", b.id).eq("sms_claimed_at", now);
    throw e;
  }
  const receipt = await db.from("bookings").update({ sms_sid: messageId }).eq("id", b.id);
  if (receipt.error) throw receipt.error;
}
