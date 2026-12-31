"use client";

import { extrasFor, installationPrice } from "@/lib/installation";
import { isExpressOnlyDate } from "@/lib/dates";
import { formatHours, isFullDay, isMultiDay, printHours } from "@/lib/duration";
import { useSetup } from "./useSetup";
import { useState } from "react";
import { BOOKING, BUSINESS, EXTRAS, SLOTS, type ExtraId } from "@/config";
import { api } from "@/lib/paths";
import { formatGBP, formatM2, type Quote } from "@/lib/pricing";
import { BookingCalendar, type SlotChoice } from "@/components/BookingCalendar";
import { AddressFields } from "@/components/AddressFields";

export type CheckoutItem =
  | { kind: "product"; productId: string; size: { label: string } | { widthCm: number; heightCm: number } }
  | {
      kind: "custom";
      uploadPath: string;
      category: "wall" | "floor";
      widthCm: number;
      heightCm: number;
      acceptLowRes: boolean;
      placement?: import("@/lib/placement").Placement;
    };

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

  const [postcode, setPostcode] = useState("");
  const [lacquer, setLacquer] = useState(false);
  const [extras, setExtras] = useState<ExtraId[]>([]);
  const express = extras.includes("express");
  // Unticking Express drops a date that only Express can book.
  if (choice && !express && isExpressOnlyDate(choice.date)) setChoice(null);
  // Big prints take the whole day. Changing to a size that needs a different
  // length of booking drops the date already picked.
  const fullDay = !!price && isFullDay(price.areaM2);
  if (choice && choice.slot !== "night" && choice.fullDay !== fullDay) setChoice(null);
  const { setup, message, failed, retry } = useSetup(postcode);
  const totals = price && setup ? installationPrice(price, setup, lacquer, extras) : null;

  const sizeText =
    sizeSummary ??
    (!item
      ? null
      : item.kind === "custom"
        ? `${item.widthCm} × ${item.heightCm} cm`
        : "label" in item.size
          ? item.size.label
          : `${item.size.widthCm} × ${item.size.heightCm} cm`);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!item || !choice || !totals || blockedReason || submitting) return;
    const form = new FormData(e.currentTarget);
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(api("/checkout"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item,
          lacquer,
          extras,
          expectedStandard: totals.standard.pricePence,
          expectedFirst: totals.first?.pricePence ?? null,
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
      retry();
      setChoice(null);
      setRefreshKey((k) => k + 1);
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-8">
      <label className="block">
        <span className="mb-2 block text-xl font-bold">1. Installation postcode</span>
        <input
          className="field uppercase"
          autoComplete="postal-code"
          required
          maxLength={10}
          placeholder="e.g. FY8 2JE"
          value={postcode}
          onChange={(e) => setPostcode(e.target.value)}
        />
        {setup?.town && <span className="mt-2 block text-sm font-semibold text-cyan">📍 {setup.town}</span>}
        <span className="mt-2 block text-xs text-zinc-400">We use Postcodes.io and Google Maps to calculate your setup fee.</span>
      </label>
      <section className="border-t border-zinc-800 pt-6">
        {sizeText && price && (
          <div className="mb-4 rounded-[14px] border border-zinc-800 px-4 py-3">
            <p className="mono-label">Your print size</p>
            <p className="font-display text-xl font-bold">
              {sizeText}
              {price && <span className="ml-2 text-sm font-normal text-zinc-400">({formatM2(price.areaM2)})</span>}
            </p>
          </div>
        )}
        {blockedReason ? (
          <p className="text-yellowk">{blockedReason}</p>
        ) : (
          price && (
            <div className="space-y-5">
              <h2 className="text-xl">Your installation price</h2>
              <div aria-live="polite">
                {message && <p className="text-sm text-zinc-300">{message}</p>}
                {failed && (
                  <button type="button" className="mt-2 text-cyan underline" onClick={retry}>
                    Try again
                  </button>
                )}
              </div>
              {totals && setup && (
                <>
                  <label className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-zinc-700 p-4 has-checked:border-cyan">
                    <input
                      type="checkbox"
                      className="mt-1 h-5 w-5 shrink-0 accent-cyan"
                      checked={lacquer}
                      onChange={(e) => setLacquer(e.target.checked)}
                    />
                    <span className="grow">
                      <span className="block font-semibold">Add protective lacquer</span>
                      <span className="text-sm text-zinc-400">
                        One spray coat on compatible surfaces. {formatGBP(setup.lacquerRate)}
                        {setup.perM2 ? "/m²" : " per job"}.
                      </span>
                    </span>
                    <span className="font-semibold text-cyan">+{formatGBP(totals.coat)}</span>
                  </label>
                  {extrasFor(EXTRAS.map((e) => e.id), price.areaM2).map((x) => (
                    <label
                      key={x.id}
                      className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-zinc-700 p-4 has-checked:border-cyan"
                    >
                      <input
                        type="checkbox"
                        className="mt-1 h-5 w-5 shrink-0 accent-cyan"
                        checked={extras.includes(x.id)}
                        onChange={(e) => setExtras((cur) => (e.target.checked ? [...cur, x.id] : cur.filter((id) => id !== x.id)))}
                      />
                      <span className="grow">
                        <span className="block font-semibold">{x.label}</span>
                        <span className="text-sm text-zinc-400">
                          {x.note}
                          {x.perM2 ? ` ${formatGBP(x.pence)}/m².` : ""}
                        </span>
                      </span>
                      <span className="whitespace-nowrap font-semibold text-cyan">
                        {x.amount === 0 && x.wasPence ? (
                          <>
                            <s className="mr-1 text-zinc-500">{formatGBP(x.wasPence)}</s>FREE
                          </>
                        ) : (
                          <>+{formatGBP(x.amount)}</>
                        )}
                      </span>
                    </label>
                  ))}
                  <div className="rounded-[18px] border border-zinc-800 bg-zinc-900/60 p-5" aria-live="polite">
                    <dl className="space-y-3 text-sm tabular-nums">
                      <div className="flex justify-between gap-3">
                        <dt>
                          Print · {formatM2(price.areaM2)} × {formatGBP(price.standard.perM2 * 100)}/m²
                        </dt>
                        <dd>{formatGBP(totals.standard.areaPence)}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>Setup &amp; installation</dt>
                        <dd>{formatGBP(totals.standard.setupPence)}</dd>
                      </div>
                      {lacquer && (
                        <div className="flex justify-between gap-3">
                          <dt>Protective lacquer</dt>
                          <dd>{formatGBP(totals.coat)}</dd>
                        </div>
                      )}
                      {extrasFor(extras, price.areaM2).map((x) => (
                        <div key={x.id} className="flex justify-between gap-3">
                          <dt>{x.label}</dt>
                          <dd>{x.amount === 0 ? "FREE" : formatGBP(x.amount)}</dd>
                        </div>
                      ))}
                      <div className="flex items-baseline justify-between gap-3 border-t border-zinc-700 pt-4 font-bold">
                        <dt>Standard total</dt>
                        <dd className="text-2xl">{formatGBP(totals.standard.pricePence)}</dd>
                      </div>
                      {totals.first && (
                        <div className="flex items-baseline justify-between gap-3 font-bold text-cyan">
                          <dt>First booking total</dt>
                          <dd className="text-2xl">{formatGBP(totals.first.pricePence)}</dd>
                        </div>
                      )}
                    </dl>
                    {totals.first && (
                      <p className="mt-2 text-sm text-zinc-300">
                        Save {formatGBP(totals.standard.pricePence - totals.first.pricePence)} on your first booking. We check your
                        email and phone number automatically.
                      </p>
                    )}
                  </div>
                </>
              )}
              <p className="text-sm text-zinc-400">
                Full payment is taken at booking. You’ll see the final amount in GBP before you pay. Installation requires a clean,
                smooth, sound surface. Please contact us first if repairs or preparation are needed.
              </p>
            </div>
          )
        )}
      </section>
      <section>
        <h2 className="mb-1 text-xl">2. Pick your installation date</h2>
        <p className="mb-4 text-sm text-zinc-400">
          Standard bookings start {BOOKING.NOTICE_DAYS + 1} days from today. Need it sooner? Add Express turnaround to unlock
          dates from tomorrow (marked ⚡). Your slot is held for {BOOKING.HOLD_MINUTES} minutes while you pay.
        </p>
        {fullDay && (
          <p className="mb-4 rounded-[14px] border border-cyan p-4 text-sm">
            <strong className="block text-base">This print needs a full day or night</strong>
            {formatM2(price.areaM2)} takes about {formatHours(printHours(price.areaM2))} hours to print, plus set-up and pack-down, so we
            reserve the whole day ({SLOTS.morning.start}–{SLOTS.evening.end}) or a night ({SLOTS.night.start}–{SLOTS.night.end}) for you.
            {isMultiDay(price.areaM2) && " In the daytime, a print this size can run past one day. We’ll agree any extra days with you after you book."}
          </p>
        )}
        <BookingCalendar firstMonth={firstMonth} lastMonth={lastMonth} value={choice} onChange={setChoice} refreshKey={refreshKey} express={express} fullDay={fullDay} />
      </section>

      <section>
        <h2 className="mb-4 text-xl">3. Your details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="mono-label label">Full name</span>
            <input name="name" required maxLength={120} autoComplete="name" className="field" />
          </label>
          <label>
            <span className="mono-label label">Best contact number</span>
            <input name="phone" required type="tel" maxLength={40} autoComplete="tel" placeholder="e.g. 07700 900123" className="field" />
            <span className="mt-1 block text-xs text-zinc-400">We&apos;ll call or text to confirm access and timings.</span>
          </label>
          <label className="sm:col-span-2">
            <span className="mono-label label">Email</span>
            <input name="email" required type="email" maxLength={200} autoComplete="email" className="field" />
          </label>
          <AddressFields postcode={postcode} setPostcode={setPostcode} />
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

      <section>
        <button type="submit" className="btn btn-cyan w-full" disabled={!item || !choice || !totals || submitting}>
          {submitting
            ? "Reserving your slot…"
            : !totals
              ? "Confirm your postcode first"
              : choice
                ? "Continue to payment →"
                : "Choose a date first"}
        </button>
        {error && (
          <p role="alert" className="mt-4 text-magenta">
            {error}
          </p>
        )}
      </section>
    </form>
  );
}
