"use client";

import { useEffect, useState, useRef, useId } from "react";
import { SLOTS, type Slot } from "@/config";
import { formatLongDate, slotLabel } from "@/lib/dates";
import { api } from "@/lib/paths";
import type { DayAvailability } from "@/lib/types";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T12:00:00Z`),
  );
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** What can be picked on a day: big prints swap morning and afternoon for the full day. */
function choices(d: DayAvailability, fullDay: boolean): { slot: Slot; whole: boolean; available: boolean }[] {
  const single = (slot: Slot) => ({ slot, whole: false, available: d.slots[slot] === "available" });
  return fullDay
    ? [{ slot: "morning", whole: true, available: d.fullDay === "available" }, single("night")]
    : (Object.keys(SLOTS) as Slot[]).map(single);
}

export type SlotChoice = { date: string; slot: Slot; fullDay: boolean } | null;

type Props = {
  firstMonth: string;
  lastMonth: string;
  value: SlotChoice;
  onChange: (v: SlotChoice) => void;
  refreshKey?: number;
  express?: boolean;
  fullDay?: boolean; // the print is too big for one slot, so daytime means a wholly free day
};

export function BookingCalendar(props: Props) {
  const popup = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [open, setOpen] = useState(false);
  const { value, onChange } = props;
  return (
    <>
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-zinc-600 bg-zinc-950 p-4 text-left hover:border-cyan"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          popup.current?.showModal();
        }}
      >
        <svg
          width="24"
          height="24"
          className="shrink-0 text-cyan"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M7 2v6m10-6v6M3 11h18M7 15h3m4 0h3" />
        </svg>
        <span className="grow font-semibold">
          {value ? formatLongDate(value.date) + " · " + slotLabel(value.slot, value.fullDay) : "Choose a date"}
        </span>
        <span className="text-sm text-cyan">{value ? "Change" : "Open calendar"}</span>
      </button>
      <p className="mt-2 text-sm text-zinc-300">We’ll contact you after booking to confirm the exact start time.</p>
      <dialog
        ref={popup}
        aria-labelledby={heading}
        onClose={() => setOpen(false)}
        className="m-auto w-[min(94vw,450px)] max-h-[92dvh] overflow-y-auto overscroll-contain rounded-3xl border border-zinc-700 bg-zinc-950 text-white backdrop:bg-black/80"
      >
        <div className="flex items-center justify-between px-5 pt-4">
          <h3 id={heading} className="text-lg font-bold">
            Choose a date
          </h3>
          <button
            type="button"
            className="cursor-pointer rounded-full border border-zinc-700 px-3 py-1 text-sm"
            onClick={() => popup.current?.close()}
          >
            Close
          </button>
        </div>
        {open && (
          <MonthGrid
            {...props}
            onChange={(choice) => {
              if (choice) {
                onChange(choice);
                popup.current?.close();
              }
            }}
          />
        )}
      </dialog>
    </>
  );
}

function MonthGrid({ firstMonth, lastMonth, value, onChange, refreshKey = 0, express = false, fullDay = false }: Props) {
  const [month, setMonth] = useState(value?.date.slice(0, 7) ?? firstMonth);
  const [days, setDays] = useState<DayAvailability[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(value?.date ?? null);

  useEffect(() => {
    let cancelled = false;
    setDays(null);
    setError(null);
    fetch(api(`/availability?month=${month}`))
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Could not load availability");
        return r.json() as Promise<{ days: DayAvailability[] }>;
      })
      .then((d) => !cancelled && setDays(d.days))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [month, refreshKey]);

  const leadingBlanks = (new Date(`${month}-01T12:00:00Z`).getUTCDay() + 6) % 7; // Monday first
  const selectedDay = days?.find((d) => d.date === selectedDate) ?? null;

  return (
    <div className="p-4 sm:p-5">
      <div className="mb-4 flex items-center justify-between">
        <button
          type="button"
          className="btn btn-small"
          onClick={() => setMonth(shiftMonth(month, -1))}
          disabled={month <= firstMonth}
          aria-label="Previous month"
        >
          ←
        </button>
        <p className="font-mono text-sm uppercase tracking-widest">{monthLabel(month)}</p>
        <button
          type="button"
          className="btn btn-small"
          onClick={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= lastMonth}
          aria-label="Next month"
        >
          →
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((d) => (
          <div key={d} className="mono-label py-1 !tracking-normal">
            {d}
          </div>
        ))}
        {Array.from({ length: leadingBlanks }, (_, i) => (
          <div key={`b${i}`} />
        ))}
        {days === null && !error
          ? Array.from({ length: 30 }, (_, i) => (
              <div key={`s${i}`} className="aspect-square animate-pulse rounded-[10px] bg-zinc-900" />
            ))
          : days?.map((d) => {
              const open = choices(d, fullDay).filter((c) => c.available).length;
              const locked = !!d.expressOnly && !express && open > 0;
              const free = locked ? 0 : open;
              const active = selectedDate === d.date;
              return (
                <button
                  key={d.date}
                  type="button"
                  disabled={free === 0}
                  onClick={() => {
                    setSelectedDate(d.date);
                  }}
                  className={`relative aspect-square rounded-[10px] border text-sm transition ${
                    active
                      ? "border-cyan bg-cyan text-ink"
                      : free === 0
                        ? "cursor-not-allowed border-transparent text-zinc-700 line-through"
                        : "border-zinc-700 hover:border-cyan"
                  }`}
                  aria-label={locked ? `${d.date}, Express only` : `${d.date}, ${free} slot${free === 1 ? "" : "s"} available`}
                  title={locked ? "Express only: tick Express turnaround to book this date" : undefined}
                >
                  {Number(d.date.slice(8))}
                  {d.expressOnly && open > 0 && (
                    <span className={`absolute right-0.5 top-0 text-[10px] ${locked ? "opacity-60" : ""}`} aria-hidden="true">⚡</span>
                  )}
                  {free > 0 && !active && (
                    <span className="absolute bottom-1 left-1/2 flex -translate-x-1/2 gap-0.5">
                      {Array.from({ length: free }, (_, i) => (
                        <span key={i} className="h-1 w-1 rounded-full bg-cyan" />
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
      </div>

      {days?.some((d) => d.expressOnly && choices(d, fullDay).some((c) => c.available)) && (
        <p className="mt-3 text-center text-xs text-zinc-300">
          ⚡ {express ? "Express dates unlocked." : "Express only. Tick Express turnaround to book these sooner dates."}
        </p>
      )}
      {error && <p className="mt-4 text-sm text-magenta">{error}</p>}

      {!selectedDay && !error && <p className="mt-3 text-center text-sm text-zinc-300">{fullDay ? "Select a day to book the full day or a night." : "Select a day to see available slots."}</p>}
      {selectedDay && (
        <div className="mt-6">
          <p className="mono-label mb-3">{formatLongDate(selectedDay.date)}</p>
          <div className={`grid gap-2 ${fullDay ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>
            {choices(selectedDay, fullDay).map(({ slot, whole, available }) => {
              const chosen = value?.date === selectedDay.date && value.slot === slot;
              return (
                <button
                  key={slot}
                  type="button"
                  aria-pressed={chosen}
                  disabled={!available}
                  onClick={() => onChange({ date: selectedDay.date, slot, fullDay: whole })}
                  className={`rounded-[14px] border p-3 text-center transition ${
                    chosen
                      ? "border-cyan bg-cyan text-ink"
                      : available
                        ? "border-zinc-700 hover:border-cyan"
                        : "border-zinc-900 text-zinc-700"
                  }`}
                >
                  <span className="block font-semibold">{whole ? "Full day" : SLOTS[slot].label}</span>
                  <span className="block text-xs opacity-80">{SLOTS[slot].start}–{SLOTS[whole ? "evening" : slot].end}</span>
                  {slot === "night" && <span className="block text-xs opacity-80">ends next morning</span>}
                  {!available && <span className="text-xs text-zinc-400">Unavailable</span>}
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-sm text-zinc-300">We’ll confirm your start time after booking.</p>
        </div>
      )}
      <p className="mt-4 rounded-[14px] border border-zinc-800 p-3 text-sm text-zinc-300">
        Need your premises open during the day? Book a Night slot, or{" "}
        <a className="text-cyan underline" href="/contact?project=commercial&hours=overnight">
          ask us about other out-of-hours times
        </a>
        .
      </p>
    </div>
  );
}
