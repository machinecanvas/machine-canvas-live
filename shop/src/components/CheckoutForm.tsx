"use client";

import { useState } from "react";
import { BOOKING, BUSINESS } from "@/config";
import { api } from "@/lib/paths";
import { formatGBP, formatM2, type Quote } from "@/lib/pricing";
import { BookingCalendar, type SlotChoice } from "@/components/BookingCalendar";
import { AddressFields } from "@/components/AddressFields";

export type CheckoutItem =
  | { kind: "product"; productId: string; size: { label: string } | { widthCm: number; heightCm: number } }
  | { kind: "custom"; uploadPath: string; category: "wall" | "floor"; widthCm: number; heightCm: number; acceptLowRes: boolean };

/**
 * Calendar + customer details + "Continue to payment". The price shown here
 * is for display only; the server recalculates it before creating the Stripe
 * session.
 */
export function CheckoutForm({
  item,
  price,
  blockedReason,
  firstMonth,
  lastMonth,
  sizeSummary,
}: {
  item: CheckoutItem | null;
  price: Quote | null;
  blockedReason: string | null;
  firstMonth: string;
  lastMonth: string;
  sizeSummary?: string;
}) {
  const [choice, setChoice] = useState<SlotChoice>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const sizeText = sizeSummary ?? (!item
    ? null
    : item.kind === "custom"
      ? `${item.widthCm} × ${item.heightCm} cm`
      : "label" in item.size
        ? item.size.label
        : `${item.size.widthCm} × ${item.size.heightCm} cm`);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!item || !choice) return;
    const form = new FormData(e.currentTarget);
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(api("/checkout"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item,
          date: choice.date,
          slot: choice.slot,
          customer: {
            name: form.get("name"),
            email: form.get("email"),
            phone: form.get("phone"),
            address: form.get("address"),
          },
          acceptTerms: form.get("terms") === "on",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error ?? "Something went wrong. Please try again.");
      window.location.assign(data.url);
    } catch (err) {
      setError((err as Error).message);
      setChoice(null);
      setRefreshKey((k) => k + 1);
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-8">
      <section>
        <h2 className="mb-1 text-xl">1. Pick your installation date</h2>
        <p className="mb-4 text-sm text-zinc-400">
          Two slots a day. Dates need at least {BOOKING.NOTICE_DAYS} days' notice. Your slot is held for {BOOKING.HOLD_MINUTES} minutes while you pay.
        </p>
        <BookingCalendar firstMonth={firstMonth} lastMonth={lastMonth} value={choice} onChange={setChoice} refreshKey={refreshKey} />
      </section>

      <section>
        <h2 className="mb-4 text-xl">2. Your details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="mono-label label">Full name</span>
            <input name="name" required maxLength={120} autoComplete="name" className="field" />
          </label>
          <label>
            <span className="mono-label label">Phone</span>
            <input name="phone" required type="tel" maxLength={40} autoComplete="tel" className="field" />
          </label>
          <label className="sm:col-span-2">
            <span className="mono-label label">Email</span>
            <input name="email" required type="email" maxLength={200} autoComplete="email" className="field" />
          </label>
          <AddressFields />
        </div>
        <label className="mt-4 flex items-start gap-3 text-sm text-zinc-400">
          <input name="terms" type="checkbox" required className="mt-1 accent-cyan" />
          <span>
            I agree to the{" "}
            <a href={`${BUSINESS.siteUrl}/terms`} target="_blank" className="underline hover:text-cyan">
              terms &amp; conditions
            </a>{" "}
            and{" "}
            <a href={`${BUSINESS.siteUrl}/refunds`} target="_blank" className="underline hover:text-cyan">
              refund &amp; cancellation policy
            </a>
            .
          </span>
        </label>
      </section>

      <section className="border-t border-zinc-800 pt-6">
        {blockedReason ? (
          <p className="text-yellowk">{blockedReason}</p>
        ) : (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              {sizeText && (
                <div className="mb-4 rounded-[14px] border border-zinc-800 px-4 py-3">
                  <p className="mono-label">Your print size</p>
                  <p className="font-display text-xl font-bold">
                    {sizeText}
                    {price && <span className="ml-2 text-sm font-normal text-zinc-400">({formatM2(price.areaM2)})</span>}
                  </p>
                  {item?.kind === "custom" && <p className="text-xs text-zinc-500">{item.category === "floor" ? "Floor" : "Wall"} print</p>}
                </div>
              )}
              <p className="mono-label">Total</p>
              <p className="font-display text-3xl font-extrabold">
                {price ? formatGBP(price.standard.pricePence) : "—"} <span className="text-sm font-normal text-zinc-400">inc. VAT &amp; installation</span>
              </p>
              {price && (
                <p className="mt-1 font-mono text-xs text-zinc-500">
                  {formatGBP(price.standard.setupPence)} setup + {formatM2(price.areaM2)} × {formatGBP(price.standard.perM2 * 100)}/m²
                </p>
              )}
              {price?.newCustomer && (
                <p className="mt-2 text-sm text-cyan">
                  First booking with us? You pay {formatGBP(price.newCustomer.pricePence)} ({formatGBP(price.newCustomer.setupPence)} setup +{" "}
                  {formatM2(price.areaM2)} × {formatGBP(price.newCustomer.perM2 * 100)}/m²), applied automatically at checkout.
                </p>
              )}
            </div>
            <button type="submit" className="btn btn-cyan" disabled={!item || !choice || submitting}>
              {submitting ? "Reserving your slot…" : choice ? "Continue to payment" : "Choose a date first"}
            </button>
          </div>
        )}
        {!blockedReason && (
          <div className="mt-6 rounded-[14px] border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-sm text-zinc-400">
            <p className="mb-1 font-semibold text-zinc-200">What&apos;s included, and possible extras</p>
            <p>
              Your price covers printing and installation on a clean, smooth, sound surface. Some jobs need extras, such as a protective lacquer coat
              (recommended for floors and busy areas), surface preparation or repairs, or travel outside our usual area. We&apos;ll check your surface
              and agree any extras with you before we start, and you&apos;ll never pay for anything you haven&apos;t agreed to.
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-4 text-magenta">
            {error}
          </p>
        )}
      </section>
    </form>
  );
}
