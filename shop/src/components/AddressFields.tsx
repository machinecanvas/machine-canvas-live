"use client";

import { useEffect, useRef, useState } from "react";

/**
 * UK installation address: line 1 (with Google Places suggestions when
 * NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is set), line 2, town and postcode.
 * Without a key it still works as a normal form with browser autofill.
 * The combined address is posted in a hidden "address" field.
 */

const MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
const POSTCODE_RE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;

type Suggestion = { text: string; toPlace: () => GPlace };
type GPlace = {
  fetchFields: (o: { fields: string[] }) => Promise<unknown>;
  addressComponents?: { longText: string; shortText: string; types: string[] }[];
};
type PlacesLib = {
  AutocompleteSessionToken: new () => unknown;
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions: (r: Record<string, unknown>) => Promise<{
      suggestions: { placePrediction: { text: { toString(): string }; toPlace: () => GPlace } | null }[];
    }>;
  };
};

let placesPromise: Promise<PlacesLib | null> | null = null;
function loadPlaces(): Promise<PlacesLib | null> {
  if (!MAPS_KEY || typeof window === "undefined") return Promise.resolve(null);
  if (placesPromise) return placesPromise;
  placesPromise = new Promise((resolve) => {
    const w = window as unknown as Record<string, unknown>;
    const cb = "__mcMapsReady";
    w[cb] = async () => {
      try {
        const g = w.google as { maps: { importLibrary: (n: string) => Promise<PlacesLib> } };
        resolve(await g.maps.importLibrary("places"));
      } catch {
        resolve(null);
      }
    };
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(MAPS_KEY)}&v=weekly&loading=async&callback=${cb}`;
    s.async = true;
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return placesPromise;
}

export function AddressFields({ postcode, setPostcode }: { postcode: string; setPostcode: (value: string) => void }) {
  const [line1, setLine1] = useState("");
  const [line2, setLine2] = useState("");
  const [town, setTown] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const lib = useRef<PlacesLib | null>(null);
  const token = useRef<unknown>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNext = useRef(false);

  useEffect(() => {
    loadPlaces().then((l) => (lib.current = l));
  }, []);

  useEffect(() => {
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    const q = line1.trim();
    if (q.length < 3) {
      setSuggestions([]);
      return;
    }
    timer.current = setTimeout(async () => {
      const l = lib.current;
      if (!l) return;
      token.current ??= new l.AutocompleteSessionToken();
      try {
        const { suggestions: res } = await l.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: q,
          sessionToken: token.current,
          includedRegionCodes: ["gb"],
          includedPrimaryTypes: ["street_address", "premise", "subpremise", "route"],
        });
        const list = res
          .map((s) => s.placePrediction)
          .filter((p): p is NonNullable<typeof p> => !!p)
          .map((p) => ({ text: p.text.toString(), toPlace: () => p.toPlace() }));
        setSuggestions(list.slice(0, 5));
        setOpen(list.length > 0);
        setActive(-1);
      } catch {
        setSuggestions([]);
      }
    }, 250);
  }, [line1]);

  async function pick(s: Suggestion) {
    setOpen(false);
    setSuggestions([]);
    try {
      const place = s.toPlace();
      await place.fetchFields({ fields: ["addressComponents"] });
      const get = (t: string) => place.addressComponents?.find((c) => c.types.includes(t))?.longText ?? "";
      const street = [get("street_number"), get("route")].filter(Boolean).join(" ");
      const premise = [get("subpremise"), get("premise")].filter(Boolean).join(", ");
      skipNext.current = true;
      setLine1(premise && street ? `${premise}, ${street}` : street || premise || s.text.split(",")[0]);
      setLine2(get("sublocality") || get("neighborhood"));
      setTown(get("postal_town") || get("locality"));
      setPostcode(get("postal_code").toUpperCase());
    } catch {
      skipNext.current = true;
      setLine1(s.text.split(",")[0]);
    }
    token.current = null;
  }

  const combined = [line1, line2, town, postcode].map((v) => v.trim()).filter(Boolean).join("\n");
  const postcodeBad = postcode.trim().length > 0 && !POSTCODE_RE.test(postcode.trim());

  return (
    <fieldset className="sm:col-span-2 grid gap-4 sm:grid-cols-2">
      <legend className="mono-label label mb-2">Installation address</legend>
      <input type="hidden" name="address" value={combined} />

      <label className="relative sm:col-span-2">
        <span className="mono-label label">Address line 1</span>
        <input
          required
          maxLength={150}
          autoComplete="address-line1"
          className="field"
          placeholder={MAPS_KEY ? "Start typing your address…" : "House number and street"}
          value={line1}
          onChange={(e) => setLine1(e.target.value)}
          onFocus={() => suggestions.length && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!open) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, suggestions.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && active >= 0) {
              e.preventDefault();
              pick(suggestions[active]);
            } else if (e.key === "Escape") setOpen(false);
          }}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
        />
        {open && (
          <ul role="listbox" className="absolute left-0 right-0 z-20 mt-1 overflow-hidden rounded-[14px] border border-zinc-700 bg-zinc-900 shadow-xl">
            {suggestions.map((s, i) => (
              <li
                key={s.text + i}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(s);
                }}
                className={`cursor-pointer px-4 py-2 text-sm ${i === active ? "bg-zinc-800 text-cyan" : "hover:bg-zinc-800"}`}
              >
                {s.text}
              </li>
            ))}
            <li className="px-4 py-1 text-right text-[10px] text-zinc-500">Powered by Google</li>
          </ul>
        )}
      </label>

      <label className="sm:col-span-2">
        <span className="mono-label label">Address line 2 (optional)</span>
        <input maxLength={150} autoComplete="address-line2" className="field" value={line2} onChange={(e) => setLine2(e.target.value)} />
      </label>

      <label>
        <span className="mono-label label">Town / city</span>
        <input required maxLength={80} autoComplete="address-level2" className="field" value={town} onChange={(e) => setTown(e.target.value)} />
      </label>

      <label>
        <span className="mono-label label">Installation postcode</span>
        <input
          required
          maxLength={10}
          autoComplete="postal-code"
          className="field uppercase"
          pattern="[A-Za-z]{1,2}[0-9][A-Za-z0-9]? ?[0-9][A-Za-z]{2}"
          title="Please enter a valid UK postcode"
          value={postcode}
          onChange={(e) => setPostcode(e.target.value)}
        />
        <span className="mt-1 block text-xs text-zinc-400">We use Postcodes.io and Google Maps to calculate your setup fee.</span>
        {postcodeBad && <span className="mt-1 block text-xs text-magenta">Please check your postcode.</span>}
      </label>
    </fieldset>
  );
}
