import type { ExtraId } from "@/config";
import { extrasFor } from "./installation";
import "server-only";
import { sendOwnerSms } from "./sms";
import { placementText } from "./placement";
import { normalisePostcode, installationPrice } from "@/lib/installation";
import { setupFor } from "@/lib/setup";
import type Stripe from "stripe";
import { BOOKING, type Category, type Slot } from "@/config";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { env, shopUrl } from "@/lib/env";
import { isSlotAvailable } from "@/lib/availability";
import { addDays, formatLongDate, isBookableDate, slotLabel, slotWindow } from "@/lib/dates";
import { formatGBP, quote, validDimensions, type Quote } from "@/lib/pricing";
import { inspectUpload, signedDownloadUrl, uploadDpi } from "@/lib/uploads";
import { bookingIsFullDay, isFullDay, occupiedSlots } from "@/lib/duration";
import { createEvent, deleteEvent } from "@/lib/gcal";
import { sendBookingEmails, sendConflictEmails } from "@/lib/email";
import type { Booking, Product } from "@/lib/types";

/** An error whose message is safe to show to the customer. */
export class BookingError extends Error {}

export type CheckoutInput = {
  lacquer: boolean;
  extras?: ExtraId[];
  expectedStandard: number;
  expectedFirst: number | null;
  item:
    | { kind: "product"; productId: string; size: { label: string } | { widthCm: number; heightCm: number } }
    | { kind: "custom"; uploadPath: string; category: Category; widthCm: number; heightCm: number; acceptLowRes: boolean; placement?: import("@/lib/placement").Placement };
  date: string;
  slot: Slot;
  customer: { name: string; email: string; phone: string; address: string };
};

type ResolvedItem = {
  productId: string | null;
  sizeLabel: string | null;
  uploadPath: string | null;
  category: Category;
  widthCm: number;
  heightCm: number;
  price: Quote;
  title: string;
  imageUrl: string | null;
};

/** Work out what is being bought and its price, entirely from server-side data. */
async function resolveItem(input: CheckoutInput["item"]): Promise<ResolvedItem> {
  if (input.kind === "product") {
    const { data, error } = await supabaseAdmin().from("products").select("*").eq("id", input.productId).eq("active", true).maybeSingle();
    if (error) throw error;
    const product = data as Product | null;
    if (!product) throw new BookingError("This product is no longer available.");
    // A listed size, or any size the customer typed in ("Custom size").
    let size: { label: string; width_cm: number; height_cm: number };
    if ("label" in input.size) {
      const label = input.size.label;
      const found = product.size_options.find((s) => s.label === label);
      if (!found) throw new BookingError("Please choose a size.");
      size = found;
    } else {
      if (!validDimensions(input.size.widthCm, input.size.heightCm)) throw new BookingError("Please enter a valid width and height.");
      size = { label: "Custom size", width_cm: input.size.widthCm, height_cm: input.size.heightCm };
    }
    return {
      productId: product.id,
      sizeLabel: size.label,
      uploadPath: null,
      category: product.category,
      widthCm: size.width_cm,
      heightCm: size.height_cm,
      price: quote(size.width_cm, size.height_cm),
      title: product.title,
      imageUrl: product.image_url,
    };
  }

  if (!validDimensions(input.widthCm, input.heightCm)) throw new BookingError("Please enter a valid width and height.");
  const upload = await inspectUpload(input.uploadPath).catch((e: Error) => {
    throw new BookingError(e.message);
  });
  const { verdict } = uploadDpi(upload, input.widthCm, input.heightCm);
  if (input.placement) {
    const p = input.placement;
    if (p.left + input.widthCm > p.surfaceWidth + 0.001 || p.top + input.heightCm > p.surfaceHeight + 0.001 ||
        p.proof === input.uploadPath || !upload.pxW || !upload.pxH ||
        Math.abs(input.widthCm * upload.pxH - input.heightCm * upload.pxW) > 0.06 * (upload.pxW + upload.pxH)) {
      throw new BookingError("The artwork must fit the surface and keep its proportions.");
    }
    const proof = await inspectUpload(p.proof).catch(() => null);
    if (!proof || proof.mime !== "image/jpeg" || !proof.pxW || !proof.pxH || Math.max(proof.pxW, proof.pxH)>1600)
      throw new BookingError("Please confirm the room preview again.");
  }
  if (verdict === "block" && !input.placement) throw new BookingError("Your image resolution is too low for this size. Please upload a larger image or choose a smaller size.");
  if (verdict !== "ok" && !input.acceptLowRes) throw new BookingError("Please confirm you're happy with the lower print resolution.");
  return {
    productId: null,
    sizeLabel: null,
    uploadPath: input.uploadPath,
    category: input.category,
    widthCm: input.widthCm,
    heightCm: input.heightCm,
    price: quote(input.widthCm, input.heightCm),
    title: "Custom print",
    imageUrl: null,
  };
}

/**
 * Release holds whose 10-minute window has passed. Their Stripe sessions are
 * expired first so a lapsed hold can never be paid for; a session that has
 * already completed is left for the webhook to mark paid.
 */
export async function expireStaleHolds(around?: string): Promise<number> {
  const db = supabaseAdmin();
  let query = db.from("bookings").select("id, stripe_session_id").eq("status", "held").lt("hold_expires_at", new Date().toISOString());
  // A night can clash with the day either side, so clear those too.
  if (around) query = query.gte("date", addDays(around, -1)).lte("date", addDays(around, 1));
  const { data, error } = await query.limit(100);
  if (error) throw error;

  let expired = 0;
  for (const hold of data) {
    if (hold.stripe_session_id) {
      try {
        await stripe().checkout.sessions.expire(hold.stripe_session_id);
      } catch {
        const session = await stripe().checkout.sessions.retrieve(hold.stripe_session_id);
        if (session.status === "complete") continue; // paid: webhook will (or did) confirm it
      }
    }
    const { error: updErr } = await db.from("bookings").update({ status: "expired" }).eq("id", hold.id).eq("status", "held");
    if (updErr) throw updErr;
    expired++;
  }
  return expired;
}

const SLOT_TAKEN = "Sorry, that slot has just been taken. Please choose another.";

/**
 * True if a new hold clashes with another booking through a full day or a
 * night. The database's unique index covers two bookings in the same slot; this
 * covers the other slots those jobs use up. It runs after the hold is saved, so
 * of two simultaneous checkouts at least one sees the other.
 */
async function overlapsAnother(bookingId: string, date: string, slot: Slot, fullDay: boolean): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from("bookings")
    .select("date, slot, width_cm, height_cm")
    .gte("date", addDays(date, -1))
    .lte("date", addDays(date, 1))
    .in("status", ["held", "paid"])
    .neq("id", bookingId);
  if (error) throw error;
  const mine = occupiedSlots(date, slot, fullDay);
  return data.some((b) => occupiedSlots(b.date, b.slot as Slot, bookingIsFullDay(b)).some((s) => mine.includes(s)));
}

/** Validate, hold the slot for 10 minutes and create a Stripe Checkout session. Returns its URL. */
export async function startCheckout(input: CheckoutInput): Promise<string> {
  const item = await resolveItem(input.item);

  const express = (input.extras ?? []).includes("express");
  if (!isBookableDate(input.date, new Date(), express)) {
    throw new BookingError(
      isBookableDate(input.date, new Date(), true)
        ? "That date needs Express turnaround. Tick Express or choose a later date."
        : "That date can't be booked. Please choose another.",
    );
  }

  const lines = input.customer.address.trim().split(/\r?\n/);
  const postcode = normalisePostcode(lines.pop() ?? "");
  if (!postcode || lines.filter(line => line.trim()).length < 2) {
    throw new BookingError("Please enter the full installation address and postcode.");
  }
  const setup = await setupFor(postcode).catch(() => {
    throw new BookingError("We couldn’t verify the installation postcode. Check it and try again.");
  });
  const extras = extrasFor(input.extras, item.price.areaM2);
  const totals = installationPrice(item.price, setup, input.lacquer, input.extras);
  if (input.expectedStandard !== totals.standard.pricePence || input.expectedFirst !== (totals.first?.pricePence ?? null)) {
    throw new BookingError("Your quote has changed. Please review the refreshed total before continuing.");
  }

  // A full-day job is stored against the morning slot; its size marks it as taking both.
  const fullDay = input.slot !== "night" && isFullDay(item.price.areaM2);
  const slot: Slot = fullDay ? "morning" : input.slot;
  await expireStaleHolds(input.date);
  if (!(await isSlotAvailable(input.date, slot, express, fullDay))) {
    throw new BookingError(fullDay ? "Sorry, that day is no longer free. Please choose another." : SLOT_TAKEN);
  }

  const db = supabaseAdmin();

  // First booking for this email/phone gets the new-customer rates.
  const fullPence = totals.standard.pricePence;
  let discountPence = 0;
  if (totals.first) {
    const { data: returning, error: rcErr } = await db.rpc("is_returning_customer", {
      p_email: input.customer.email,
      p_phone: input.customer.phone,
    });
    if (rcErr) throw rcErr;
    if (returning !== true) discountPence = fullPence - totals.first.pricePence;
  }
  const chargePence = fullPence - discountPence;

  const { data: bookingId, error } = await db.rpc("create_hold", {
    p_product_id: item.productId,
    p_size_label: [item.sizeLabel, input.lacquer ? "Protective lacquer" : "", ...extras.map((x) => x.label)].filter(Boolean).join(" · ") || item.sizeLabel,
    p_custom_upload_path: item.uploadPath,
    p_width_cm: item.widthCm,
    p_height_cm: item.heightCm,
    p_category: item.category,
    p_date: input.date,
    p_slot: slot,
    p_customer_name: input.customer.name,
    p_customer_email: input.customer.email,
    p_customer_phone: input.customer.phone,
    p_install_address: input.customer.address,
    p_amount_pence: chargePence,
    p_discount_pence: discountPence,
    p_hold_minutes: BOOKING.HOLD_MINUTES,
  });
  if (error) {
    if (error.message.includes("slot_taken")) throw new BookingError(SLOT_TAKEN);
    if (error.message.includes("blocked")) throw new BookingError("That date isn't available. Please choose another.");
    throw error;
  }

  const size = `${item.widthCm} × ${item.heightCm} cm`;
  const when = `${formatLongDate(input.date)}, ${slotLabel(slot, fullDay)}`;
  try {
    if (await overlapsAnother(bookingId, input.date, slot, fullDay)) throw new BookingError(SLOT_TAKEN);
    if (input.item.kind === "custom" && input.item.placement) {
      const { error: placementError } = await db.from("bookings").update({ placement: input.item.placement })
        .eq("id", bookingId).eq("status", "held").select("id").single();
      if (placementError) throw placementError;
    }
    const session = await stripe().checkout.sessions.create(
      {
        mode: "payment",
        currency: "gbp",
        customer_email: input.customer.email,
        client_reference_id: bookingId,
        metadata: { booking_id: bookingId, lacquer: input.lacquer ? "yes" : "no", extras: extras.map((x) => x.id).join(",") || "none" },
        payment_intent_data: { metadata: { booking_id: bookingId, lacquer: input.lacquer ? "yes" : "no", extras: extras.map((x) => x.id).join(",") || "none" } },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "gbp",
              unit_amount: chargePence,
              tax_behavior: "inclusive",
              product_data: {
                name: `${item.title}: ${item.category} print, supplied and installed`,
                description: [
                  `${item.sizeLabel ? `${item.sizeLabel}, ` : ""}${size}. Installation ${when}. We’ll confirm the start time after booking.`,
                  discountPence ? `New customer price applied (normally ${formatGBP(fullPence)}).` : "",
                  input.lacquer ? `Protective lacquer included (${formatGBP(totals.coat)}).` : "Without lacquer.",
                  ...extras.map((x) => x.amount ? `${x.label} included (${formatGBP(x.amount)}).` : `${x.label} included free.`),
                ]
                  .filter(Boolean)
                  .join(" "),
                // Stripe needs absolute URLs; bundled images are stored as "/shop/…".
                ...(item.imageUrl ? { images: [item.imageUrl.startsWith("/") ? `${env.siteUrl()}${item.imageUrl}` : item.imageUrl] } : {}),
              },
            },
          },
        ],
        // Stripe's minimum is 30 minutes; our own 10-minute hold is enforced
        // by expireStaleHolds, which expires this session early.
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60 + 60,
        success_url: `${shopUrl("/success")}?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${shopUrl("/api/checkout/cancel")}?booking=${bookingId}`,
      },
      { idempotencyKey: `checkout-${bookingId}` },
    );
    const { error: updErr } = await db.from("bookings").update({ stripe_session_id: session.id }).eq("id", bookingId);
    if (updErr) throw updErr;
    if (!session.url) throw new Error("Stripe returned no checkout URL");
    return session.url;
  } catch (e) {
    await db.from("bookings").update({ status: "expired" }).eq("id", bookingId).eq("status", "held");
    throw e;
  }
}

/** Customer backed out of Stripe Checkout: free the slot straight away. */
export async function releaseHold(bookingId: string): Promise<void> {
  const db = supabaseAdmin();
  const { data } = await db.from("bookings").select("id, status, stripe_session_id").eq("id", bookingId).maybeSingle();
  if (!data || data.status !== "held") return;
  if (data.stripe_session_id) {
    try {
      await stripe().checkout.sessions.expire(data.stripe_session_id);
    } catch {
      const session = await stripe().checkout.sessions.retrieve(data.stripe_session_id);
      if (session.status === "complete") return;
    }
  }
  await db.from("bookings").update({ status: "expired" }).eq("id", bookingId).eq("status", "held");
}

async function loadBooking(id: string): Promise<Booking> {
  const { data, error } = await supabaseAdmin().from("bookings").select("*").eq("id", id).single();
  if (error) throw error;
  return data as Booking;
}

async function itemTitle(booking: Booking): Promise<string> {
  if (!booking.product_id) return booking.custom_upload_path ? "Custom print" : "Print";
  const { data } = await supabaseAdmin().from("products").select("title").eq("id", booking.product_id).maybeSingle();
  return data?.title ?? "Print";
}

/**
 * Confirm a paid Checkout session (Stripe webhook). Safe to call repeatedly:
 * each side effect records that it has happened and is skipped on retries.
 */
export async function fulfilSession(session: Stripe.Checkout.Session): Promise<void> {
  const bookingId = session.metadata?.booking_id;
  if (!bookingId) return; // not a shop session
  if (session.payment_status !== "paid") return; // async payment: wait for async_payment_succeeded

  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? null);
  const db = supabaseAdmin();
  const { data: result, error } = await db.rpc("mark_booking_paid", {
    p_booking_id: bookingId,
    p_session_id: session.id,
    p_payment_intent_id: paymentIntent,
  });
  if (error) throw error;

  if (result === "not_found") {
    console.error(`Stripe session ${session.id} has no matching booking ${bookingId}`);
    return;
  }

  const booking = await loadBooking(bookingId);

  if (result === "conflict") {
    if (!booking.refunded_at && paymentIntent) {
      await stripe().refunds.create({ payment_intent: paymentIntent }, { idempotencyKey: `conflict-refund-${bookingId}` });
      await db.from("bookings").update({ refunded_at: new Date().toISOString(), status: "cancelled" }).eq("id", bookingId);
      await sendConflictEmails(booking);
    }
    return;
  }

  if (booking.status !== "paid") return;
  const title = await itemTitle(booking);
  const downloadLink = booking.custom_upload_path ? await signedDownloadUrl(booking.custom_upload_path) : null;

  const notifyCalendar = async () => {
    if (booking.calendar_event_id) return;
    const { start, end } = slotWindow(booking.date, booking.slot, bookingIsFullDay(booking));
    const lines = [
      `${title}: ${booking.category} print, ${booking.size_label ? `${booking.size_label}, ` : ""}${Number(booking.width_cm)} × ${Number(booking.height_cm)} cm`,
      booking.placement ? placementText(booking.placement, booking.category) : "",
      `Customer: ${booking.customer_name}, ${booking.customer_phone}, ${booking.customer_email}`,
      `Paid: £${(booking.amount_pence / 100).toFixed(2)}${booking.discount_pence ? ` (new customer discount £${(booking.discount_pence / 100).toFixed(2)})` : ""}`,
      downloadLink ? `Artwork (link valid 7 days, fresh link in admin): ${downloadLink}` : "",
      `Booking ID: ${booking.id}`,
    ].filter(Boolean);
    const eventId = await createEvent({
      bookingId: booking.id,
      summary: `Install: ${title} (${booking.category}) – ${booking.customer_name}`,
      description: lines.join("\n"),
      location: booking.install_address,
      start,
      end,
    });
    if (eventId) {
      const update = await db.from("bookings").update({ calendar_event_id: eventId }).eq("id", bookingId);
      if (update.error) throw update.error;
    }
  };

  const notifyByEmail = async () => {
    if (booking.emails_sent_at) return;
    const proofLink = booking.placement ? await signedDownloadUrl(booking.placement.proof) : null;
    if ((booking.placement && !proofLink) || (booking.custom_upload_path && !downloadLink)) throw Error("File link unavailable");
    await sendBookingEmails({ booking, itemTitle: title, customUploadLink: downloadLink, proofLink });
    const sent = await db.from("bookings").update({ emails_sent_at: new Date().toISOString() }).eq("id", bookingId);
    if (sent.error) throw sent.error;
  };
  const notifications = await Promise.allSettled([notifyCalendar(), notifyByEmail(), sendOwnerSms(booking)]);
  for (const outcome of notifications) if (outcome.status === "rejected") throw outcome.reason;
}

/** Stripe told us a Checkout session expired: free its slot if still held. */
export async function expireSession(session: Stripe.Checkout.Session): Promise<void> {
  const bookingId = session.metadata?.booking_id;
  if (!bookingId) return;
  await supabaseAdmin().from("bookings").update({ status: "expired" }).eq("id", bookingId).eq("stripe_session_id", session.id).eq("status", "held");
}

/** Admin cancel: refund if paid, free the slot, remove the calendar event. */
export async function cancelBooking(bookingId: string): Promise<void> {
  const booking = await loadBooking(bookingId);
  if (booking.status === "cancelled" || booking.status === "expired") return;

  if (booking.status === "held") {
    await releaseHold(bookingId);
    return;
  }

  if (booking.stripe_payment_intent_id && !booking.refunded_at) {
    await stripe().refunds.create({ payment_intent: booking.stripe_payment_intent_id }, { idempotencyKey: `cancel-refund-${bookingId}` });
  }
  if (booking.calendar_event_id) await deleteEvent(booking.calendar_event_id);

  const { error } = await supabaseAdmin()
    .from("bookings")
    .update({ status: "cancelled", refunded_at: booking.refunded_at ?? new Date().toISOString(), calendar_event_id: null })
    .eq("id", bookingId);
  if (error) throw error;
}
