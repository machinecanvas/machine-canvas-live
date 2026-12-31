# Machine Canvas shop

Online shop and booking system for machinecanvas-wallandfloorprinting.com. Customers buy a wall or floor print (or upload their own image), choose an installation date and slot, pay with Stripe, and get a confirmation email with a calendar invite. The owner manages products, bookings and block-out dates at `/shop/admin`.

## How it fits with the main site

The main site is static HTML on Netlify. The shop is a separate Next.js app in this `shop/` folder, deployed as a **second Netlify site** (base directory `shop`) with `basePath: "/shop"`. The main Netlify site proxies `/shop/*` to it (see `_redirects` in the repo root), so customers stay on `machinecanvas-wallandfloorprinting.com/shop`. The main site's pages link to it from the nav and footer.

```
Browser ──> Netlify (static site) ──/shop/*──> Netlify shop site (this app) ──> Supabase (DB, storage, auth)
                                                                 ├─> Stripe Checkout + webhook
                                                                 ├─> Google Calendar (service account)
                                                                 └─> Resend (emails)
```

| Path | What |
|---|---|
| `/shop` | Product grid, filter by wall/floor |
| `/shop/<slug>` | Product page: size, calendar, details, checkout |
| `/shop/custom` | Upload your own image, live price, DPI check, checkout |
| `/shop/admin` | Owner admin (email code sign-in, allow-listed emails only) |
| `/shop/api/stripe/webhook` | Stripe webhook |
| `/shop/api/cron/expire-holds` | Releases lapsed slot holds (Netlify scheduled function) |

Key files: `src/config.ts` (prices, slot times, notice period, limits), `src/lib/pricing.ts` (custom print price and new-customer discount), `src/lib/booking.ts` (hold → checkout → payment → calendar/email → cancel/refund), `supabase/migrations/0001_shop.sql` (schema).

## How bookings stay safe

- **No double-booking.** A unique index on `(date, slot)` for `held`/`paid` bookings means the database itself rejects a second booking for the same slot.
- **Full-day jobs.** Prints that won't fit one slot (over 15 m²: `DURATION` in `src/config.ts`, 5 m² an hour plus 2 hours' set-up) reserve the whole day, 07:00–18:00, and are only offered on days with both slots free. They are stored against the morning slot and recognised by their print size, so no extra database column is needed. After saving a hold, checkout looks for an overlap between a full day and the other half and releases the hold if there is one.
- **Night jobs.** 19:00–05:00, same price as daytime, any size. A night also keeps the afternoon before and the morning after free, so it isn't offered before a blocked morning, bank holiday or busy morning.
- **Prices are never trusted from the browser.** The server looks up the product price, or recalculates the custom price, and checks the slot again before creating the Stripe session.
- **10-minute holds.** Continuing to payment creates a `held` booking. Stripe sessions must last at least 30 minutes, so when a hold lapses the app expires the Stripe session first, which stops it being paid, and then frees the slot. This runs every minute (cron), when someone else tries the same slot, and on Stripe's `checkout.session.expired` webhook.
- **Late payments.** If a payment somehow completes after its slot was rebooked, the customer is refunded automatically and both of you get an email.
- **Idempotent webhook.** Stripe retries are safe. The paid status and `purchase_count` increment happen once, in one database transaction. The calendar event and emails each record that they've been done, so a retry only re-runs what failed.
- **Customer uploads are private.** They go straight from the browser to a private bucket via a one-time signed URL. At checkout the server checks size, type and file signature, and recomputes DPI. You get a signed download link that expires; the admin page always generates a fresh one.
- **Rate limits** on availability, uploads, checkout and admin sign-in are stored in Postgres, so they apply across all serverless instances.

## Setup

Do everything in **test mode** first and run the checklist at the bottom before going live.

### 1. Supabase

1. Create a project at supabase.com (region: London `eu-west-2`).
2. Open `supabase/setup.sql`, copy **all of its contents** (not just the file name), paste them into **SQL Editor → New query** and click **Run**. It should say "Success. No rows returned". This creates the tables, functions, security policies, two storage buckets (`product-images` public, `custom-uploads` private) and the five launch products. It's safe to run again if anything goes wrong. (The same SQL is split into `migrations/0001_shop.sql`, `0002_window_prints.sql` and `0003_area_pricing.sql` for the Supabase CLI.)
3. **Project settings → API keys**: copy the project URL, the **publishable** key and a **secret** key into the env vars below.
4. **Authentication → Email templates → Magic link**: add the code so the admin sign-in email includes it, e.g. `<p>Your sign-in code: <strong>{{ .Token }}</strong></p>`.
5. Optional but recommended: **Authentication → SMTP** — send auth emails through Resend (smtp.resend.com), because Supabase's built-in email is heavily rate-limited.

### 2. Stripe

1. In test mode, copy the secret key (`sk_test_…`) into `STRIPE_SECRET_KEY`.
2. **Developers → Webhooks → Add endpoint**
   - URL: `https://machinecanvas-wallandfloorprinting.com/shop/api/stripe/webhook`
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`
   - Copy the signing secret (`whsec_…`) into `STRIPE_WEBHOOK_SECRET`.
3. Settings → Business: set the public business name and support email (they show on Checkout and receipts). Turn on email receipts if you want Stripe's receipt as well as ours.
4. For local testing: `stripe listen --forward-to localhost:3000/shop/api/stripe/webhook` and use the `whsec_` it prints.

### 3. Google Calendar

1. In Google Cloud Console, create a project and enable the **Google Calendar API**.
2. **IAM → Service accounts → Create**. Then open it → **Keys → Add key → JSON** and download the key file.
3. In Google Calendar → the calendar you use for jobs → **Settings and sharing → Share with specific people** → add the service account's email with **"Make changes to events"**.
4. On the same page, copy the **Calendar ID** (for your main calendar it's your Gmail address).
5. Env vars: `GOOGLE_SERVICE_ACCOUNT_EMAIL` = `client_email` from the JSON, `GOOGLE_PRIVATE_KEY` = `private_key` from the JSON (keep the `\n`s), `GOOGLE_CALENDAR_ID`.

Any event in this calendar blocks the slots it overlaps (e.g. a 10:00–11:00 dentist appointment blocks the morning slot). Paid bookings are added to it automatically.

### 4. Resend

1. Add and verify `machinecanvas-wallandfloorprinting.com` under **Domains** by adding the DNS records it shows at your DNS provider.
2. Create an API key → `RESEND_API_KEY`. Set `EMAIL_FROM` to an address on the verified domain.

### 5. Netlify (shop site)

1. In Netlify, **Add new project → Import an existing project → GitHub** → `machinecanvas/machine-canvas-live`.
2. Set **Base directory** to `shop`. Netlify reads `shop/netlify.toml` (build `npm run build`, publish `.next`) and applies its Next.js adapter automatically.
3. Add every variable from `.env.example` under **Site configuration → Environment variables**, scoped to Builds, Functions and Runtime. Use test keys for Deploy Previews.
4. Deploy and note the site's `*.netlify.app` domain.
5. **Scheduled job:** `netlify/functions/expire-holds.mts` calls `/shop/api/cron/expire-holds` every 10 minutes with `CRON_SECRET`. Lapsed holds also show as free straight away and are released when someone books the same slot or Stripe expires the checkout.

### 6. Connect the main site

In `_redirects` at the repo root, the two `/shop` lines point at the shop site's `*.netlify.app` domain, so customers stay on `machinecanvas-wallandfloorprinting.com/shop`.

### Environment variables

See `.env.example`. None of these belong in git: `.env*.local` is ignored.

## Local development

```bash
cd shop
cp .env.example .env.local   # fill in test keys
npm install
npm run dev                  # http://localhost:3000/shop
npm test                     # pricing, dates and .ics unit tests
npm run lint                 # TypeScript check
```

Set `SITE_URL=http://localhost:3000` locally so Stripe redirects back to your machine.

## Configuration (`src/config.ts`)

Every print, shop designs and custom uploads alike, is priced by area: **£197 setup + £97 per m²** before postcode and finish options, same for walls and floors (a 1 m × 1.5 m print is £197 + 1.5 × £97 = £342.50). **A customer's first booking is £150 setup + £50 per m²** instead (1 m × 1.5 m = £225). A customer counts as new if no paid booking, or current slot hold, exists for their email or phone number. This is decided on the server at checkout and shown on the Stripe page, in the emails and in the admin. Set `PRICING.NEW_CUSTOMER` to `null` to switch the offer off. Every design also has a **Custom size** option: the customer types a width and height (proportions locked by default) and the price updates live. Other settings: slot names and times, notice period (2 days), how far ahead customers can book (180 days), hold length (10 min), upload limits and DPI thresholds (warn below 100, block below 50). Change a value and redeploy. The unit tests in `src/lib/pricing.test.ts` pin the current formula, so update them along with the pricing. In the admin you set each design's listed sizes; their prices are worked out from the formula.

## Postcode checkout

Set `ROUTES_API` (or `GOOGLE_ROUTES_API_KEY`) on the **shop** Netlify site under Site configuration → Environment variables, scoped to Functions and Runtime. Use a server key restricted to the Google Routes API, with billing and a sensible quota. Keep it separate from the browser Places key. Redeploy after setting it, and use test Stripe and a test database for end-to-end checks.

The setup endpoint checks a GB postcode using Postcodes.io and requests a driving route from St Annes station (FY8 2JE) to the postcode centre and back. Both legs are added before rounding the fuel amount once to the nearest pound. The quote and checkout independently calculate setup, so budget for two route requests per completed checkout as well as quote-only requests. No customer name, street address or contact details are sent for routing. The checkout uses the final line of the saved installation address and rejects a changed total before reserving a slot. Failed lookups prevent payment.

Pricing inputs live in `src/lib/setup.ts`. The optional single coat uses a material benchmark of [£71.99/L](https://www.multisupplies4u.co.uk/product/marabu-clearshield-select-gloss-1-litre-vinyl-banners-and-rigid-substrates/) and [10 m²/L sprayed](https://www.digit.hu/shop_ordered/18410/pic/Adatlap/marabu/data-clearshield-select.pdf), doubled to £14.40/m². This excludes labour and masking. Confirm coating compatibility for each substrate and floor application before offering it. The booking size label records the finish for admin, calendar and emails. Stripe metadata records the choice. No database migration is required.

Before merging, test an out-of-town postcode with the key, check both rates and both lacquer choices against Stripe test mode, and set the server key for Production. Do not merge with the key missing.

## Room photos

Each product can have a **room photo**: the print shown on a wall in a real-looking room, used as the main image in the shop. For the launch prints these are made by `scripts/room-mockups.mjs` from empty-room photos in `mockups/rooms/`. The script places the actual design onto the wall at its true size (the scale is measured from furniture in the room) and blends it like ink on paint. Placement for each product is in `mockups/room-mockups.json`. Run `node scripts/room-mockups.mjs` after changing a design or a placement. For new products, upload a room photo in the admin.

## Admin

Go to `/shop/admin`, enter an email from `ADMIN_EMAILS`, and type the 6-digit code from the email.

- **Products:** drag and drop the design image (and optionally a room photo) (the original is kept and a 1600px WebP is generated), then set title, description, wall/floor, one or more listed sizes (prices are worked out from the size) and whether it's visible. The list shows how many times each product has sold. You can hide/show or delete a product; deleting keeps its past bookings.
- **Bookings:** upcoming and past, with customer details and a download link for custom artwork. **Cancel & refund** refunds in full through Stripe, frees the slot and deletes the calendar event.
- **Block-out dates:** block a whole day or one slot. Existing bookings on that day are not affected.

## Test checklist (Stripe test mode)

- [ ] First booking with a new email: Stripe shows the new-customer price (£225 for 1 m × 1.5 m). A second booking with the same email or phone is full price (£342.50).
- [ ] Custom size on a design: change the width, the height follows, and the price updates; checkout charges that exact amount.
- [ ] Product purchase with card `4242 4242 4242 4242`: success page shows; customer and owner emails arrive with a working `.ics`; calendar event created; `purchase_count` +1; the slot now shows as taken.
- [ ] Custom upload: a small JPG at a big size shows the warning or block; a PDF uploads; the owner email download link works.
- [ ] Two browsers pick the same slot at once: the second gets "slot has just been taken".
- [ ] Press back on Stripe Checkout: the slot is freed immediately.
- [ ] Leave Checkout open for more than 10 minutes: the slot is freed and the Stripe page can no longer be paid.
- [ ] Card `4000 0000 0000 9995` (declined): no booking confirmed.
- [ ] Admin cancel & refund: the refund appears in Stripe, the calendar event is gone and the slot is free again.
- [ ] Add a block-out and a personal event in Google Calendar: both slots disappear from the calendar.
- [ ] `stripe events resend <evt_id>` on a completed session: no duplicate emails or events.

Then switch to live keys, create a live-mode webhook endpoint, and repeat one real low-value purchase and refund.

## Housekeeping

- Custom uploads from abandoned checkouts stay in `custom-uploads/pending/`. Clear old files there occasionally (Supabase dashboard → Storage).
- The `rate_limits` table cleans itself up.

## Room preview and booking alerts

- Apply supabase/migrations/0005_room_preview.sql to existing shops before deployment. Fresh installs include these fields in setup.sql.
- Apply supabase/migrations/0006_night_slot.sql to existing shops before deploying night slots; without it, night bookings are refused by the database.
- Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER and OWNER_SMS_TO in the shop server environment. Use an SMS-enabled sender and international phone numbers. Check the existing OWNER_EMAIL, Resend, Stripe webhook, private storage and Google Routes settings.
- Test /shop/custom with a four-corner wall and floor, then test a booking using Stripe test mode and designated test notification recipients. The private artwork upload is untouched. The separate JPEG proof contains the room and placement. No AI provider receives either image.
- Morning runs 07:00–12:00 and afternoon 13:00–18:00 UK time. Afternoon retains the database key evening for compatibility with blockouts. Review any existing future appointments before switching times. Existing calendar entries are not moved automatically.
- Signed paid webhooks trigger owner and customer email, owner SMS, and configured calendar sync. A stored Twilio SID means submitted, not proof of delivery. Check the Twilio logs after errors before replaying a webhook. An ambiguous network failure can cause a repeat text.
- The paid booking in /shop/admin offers the original and approved proof separately. Use Prepare print file on a desktop browser for an RGB PNG at the ordered size (up to 300 megapixels and 60,000 pixels on either edge, subject to browser memory). This resamples pixels. It does not invent detail, colour-manage the printer, or generate white ink layers. Check low-resolution artwork at full size and proof the output in the RIP. PDFs use the original download.
