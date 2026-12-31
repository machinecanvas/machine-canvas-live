// Business settings for the shop. Everything that affects price or
// availability lives here so it can be changed in one place.

export type Category = "wall" | "floor" | "buddha";
export type Slot = "morning" | "evening" | "night";

export const CATEGORIES: Category[] = ["wall", "floor", "buddha"];

// Every print (shop designs and custom uploads) is priced the same way,
// with a base setup fee plus a rate per m² of print area. Walls and
// floors are priced the same. A customer's first booking (no earlier paid
// booking with the same email or phone) gets the NEW_CUSTOMER rates instead.
export const PRICING = {
  // One price for everyone. Setup = SETUP (equipment, lifting, set-up and pack-down)
  // + PREP_PER_M2 × area (image preparation and upscaling to print size) + fuel from the postcode.
  SETUP: 99, // £ per job: on-site set-up (lifting, rigging, set-up, pack-down and equipment). Travel is added separately.
  PREP_PER_M2: 8, // £ per m²
  PER_M2: 50, // £ per m² printed
  NEW_CUSTOMER: null, // first-booking offer switched off; e.g. { SETUP: 100, PER_M2: 45 }
} as { SETUP: number; PREP_PER_M2: number; PER_M2: number; NEW_CUSTOMER: { SETUP: number; PER_M2: number } | null };

export const SLOTS: Record<Slot, { label: string; start: string; end: string }> = {
  morning: { label: "Morning", start: "07:00", end: "12:00" },
  evening: { label: "Afternoon", start: "13:00", end: "18:00" },
  night: { label: "Night", start: "19:00", end: "05:00" }, // ends the next morning; one whole shift for a print of any size, same price as daytime
};

// How long a job takes. A print that can't be set up, printed and packed down
// within one slot reserves the whole day (07:00–18:00): over 15 m² at these values.
export const DURATION = {
  PRINT_M2_PER_HOUR: 5, // printer speed
  SETUP_HOURS: 2, // set-up and pack-down allowed per job
};

// Exterior weatherproofing: 2 coats of lacquer plus labour, with a 100% margin, per m².
// Lacquer £71.99/L covering 10 m²; labour £25/h at about 10 minutes per m² (masking, spraying, drying between coats).
const WP = { coats: 2, litrePence: 7199, m2PerLitre: 10, labourPencePerHour: 2500, minutesPerM2: 10, markup: 2 };
export const WEATHERPROOF_PENCE_PER_M2 = Math.round(
  (WP.coats * (WP.litrePence / WP.m2PerLitre) + (WP.labourPencePerHour * WP.minutesPerM2) / 60) * WP.markup,
);

// Optional extras, added after any new-customer discount. perM2 extras scale with the printed area.
export const EXTRAS = [
  { id: "weatherproof", label: "Exterior weatherproofing", pence: WEATHERPROOF_PENCE_PER_M2, wasPence: 0, perM2: true, note: "Two coats of protective lacquer for outdoor walls and floors." },
  { id: "express", label: "Express turnaround", pence: 15000, wasPence: 0, perM2: false, note: "Book from tomorrow instead of 5 days ahead, plus your artwork proof within 24 hours." },
  { id: "design", label: "Full design service", pence: 0, wasPence: 10000, perM2: false, note: "Free on every booking: we design or adapt the artwork with you before printing." },
] as const;
export type ExtraId = (typeof EXTRAS)[number]["id"];

// Driving time, there and back, charged into the setup fee (from the Routes API).
export const DRIVING = { PENCE_PER_HOUR: 2500, FALLBACK_MPH: 50 };

export const BOOKING = {
  TIMEZONE: "Europe/London",
  NOTICE_DAYS: 4, // standard: dates within this many days cannot be booked (first date = today + 5)
  EXPRESS_NOTICE_DAYS: 0, // express turnaround: bookable from tomorrow
  MAX_DAYS_AHEAD: 180,
  HOLD_MINUTES: 10,
};

// Slots that can never be booked, by weekday (0 = Sunday … 6 = Saturday).
// Monday, Wednesday and Friday mornings are kept free for medical appointments.
export const WEEKLY_BLOCKS: Partial<Record<number, Slot[]>> = {
  1: ["morning"],
  3: ["morning"],
  5: ["morning"],
};

// England and Wales bank holidays plus Christmas and Boxing Day, blocked all day.
// The live GOV.UK list is also checked; this is the fallback.
export const HOLIDAYS = [
  "2026-12-25", "2026-12-26", "2026-12-28",
  "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30",
  "2027-12-25", "2027-12-26", "2027-12-27", "2027-12-28",
  "2028-01-03", "2028-04-14", "2028-04-17", "2028-05-01", "2028-05-29", "2028-08-28",
  "2028-12-25", "2028-12-26",
];

export const CUSTOM_UPLOAD = {
  MAX_BYTES: 50 * 1024 * 1024,
  MIME_TYPES: ["image/jpeg", "image/png", "application/pdf"],
  PRINT_PPI: 150, // resolution the print file is prepared at (after upscaling)
  WARN_DPI: 100,
  BLOCK_DPI: 50,
  MIN_CM: 20,
  MAX_WIDTH_CM: 10000, // any practical width: wide prints are split into panels
  MAX_HEIGHT_CM: 400, // the printer reaches 4 m high
};

export const BUSINESS = {
  name: "Machine Canvas",
  siteUrl: "https://machinecanvas-wallandfloorprinting.com",
  contactEmail: "info@machinecanvas-wallandfloorprinting.com",
  phone: "+44 330 043 5570",
};
