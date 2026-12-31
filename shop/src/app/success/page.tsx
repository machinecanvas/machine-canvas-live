import type { Metadata } from "next";
import Link from "next/link";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { formatLongDate, slotLabel } from "@/lib/dates";
import { bookingIsFullDay } from "@/lib/duration";
import { formatGBP } from "@/lib/pricing";
import type { Booking } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Booking confirmed", robots: { index: false } };

export default async function SuccessPage({ searchParams }: { searchParams: Promise<{ session_id?: string }> }) {
  const { session_id } = await searchParams;
  let booking: Booking | null = null;
  if (session_id?.startsWith("cs_")) {
    const session = await stripe().checkout.sessions.retrieve(session_id).catch(() => null);
    const id = session?.metadata?.booking_id;
    if (session?.payment_status === "paid" && id) {
      const { data } = await supabaseAdmin().from("bookings").select("*").eq("id", id).eq("stripe_session_id", session.id).maybeSingle();
      booking = data as Booking | null;
    }
  }

  if (!booking || booking.status !== "paid") return (
    <div className="mx-auto max-w-2xl text-center">
      <h1 className="text-3xl">Booking not yet confirmed</h1>
      <p className="my-4">If you have paid, wait for your confirmation email or refresh this page. Please don’t pay twice.</p>
      <Link href="/" className="btn">Back to the shop</Link>
    </div>
  );
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className="mono-label mb-3">Payment received</p>
      <h1 className="font-serif text-4xl font-black sm:text-5xl">You're booked in</h1>
      {booking ? (
        <div className="mt-8 rounded-[22px] border border-zinc-800 p-6 text-left">
          <dl className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <dt className="mono-label">Reference</dt>
            <dd className="font-mono">{booking.id.slice(0, 8).toUpperCase()}</dd>
            <dt className="mono-label">Install date</dt>
            <dd>
              {formatLongDate(booking.date)}, {slotLabel(booking.slot, bookingIsFullDay(booking))}<p className="mt-1 text-sm text-zinc-300">We’ll contact you to confirm the exact start time.</p>
            </dd>
            <dt className="mono-label">Address</dt>
            <dd className="whitespace-pre-line">{booking.install_address}</dd>
            <dt className="mono-label">Paid</dt>
            <dd>{formatGBP(booking.amount_pence)}</dd>
          </dl>
        </div>
      ) : null}
      <p className="mt-8 text-zinc-400">
        A confirmation email with a calendar invite is on its way to you. If it hasn't arrived in a few minutes, check your spam folder or get in touch.
      </p>
      <Link href="/" className="btn mt-8">
        Back to the shop
      </Link>
    </div>
  );
}
