# Hotel inventory, deployment and test-mode operations

## Deployment readiness

The hotel schema is created and upgraded when `server.js` starts. By default, the backend opens SQLite at `server/travel.db`; `SQLITE_DB_PATH` can select an alternate database file for isolated local/test runs. The checked-in Vercel configurations serve the React frontends only. Do not run this SQLite backend as an ephemeral/serverless function or on multiple instances with separate local disks. Deploy the Express process to a single persistent host/volume, or move to a shared production database before enabling bookings. Configure frontend `VITE_API_URL` to the public Express base URL and add that exact frontend origin to `allowedOrigins` in `server.js`.

Do not enable live hotel bookings until a persistent backend, production secrets, Razorpay webhook delivery, and verified inventory have all been configured and tested in Razorpay Test Mode.

## Environment variables

Set server variables in the backend host's secret/environment settings (or `server/.env` for local development). Do not commit credentials. `VITE_` variables are embedded in frontend JavaScript and are public; never put server secrets in them.

| Variable | Required when | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Production | Set to `production` for secure production cookies and production behavior. |
| `JWT_SECRET` | Production | Signs/verifies login cookies. Production startup requires at least 32 characters; use a unique cryptographically random value and keep it stable across server restarts/instances. |
| `PORT` | Optional | Express listen port; defaults to `3000`. Use the port supplied by the backend host. |
| `SQLITE_DB_PATH` | Optional | SQLite database file path. Defaults to `server/travel.db`; use a separate path for isolated local/test runs so startup migrations do not touch the main database. |
| `RAZORPAY_KEY_ID` | Hotel checkout | Razorpay Checkout key ID. Use the Test Mode key in staging and Live Mode key only for approved production launch. |
| `RAZORPAY_KEY_SECRET` | Hotel checkout | Server-only Razorpay API key secret for order/refund calls and payment-signature verification. Never expose it to the frontend. |
| `RAZORPAY_WEBHOOK_SECRET` | Refund status reconciliation | Separate secret configured on the Razorpay webhook. Without it, refund webhook requests are rejected and refundable cancellations can remain pending. |
| `HOTEL_ADMIN_EMAILS` | Inventory setup | Comma-separated email addresses of existing TravelHub accounts authorized to configure inventory. Compared case-insensitively with the authenticated account's email in the backend database. |
| `VITE_API_URL` | Frontend deployment | Public backend API base URL. If omitted, production frontend builds use this project's Render backend; set this in the build environment to override it when deploying a different backend. |
| `VITE_GOOGLE_MAPS_API_KEY` | Map/Places features | Public browser key for Google Maps/Places. Restrict it by allowed referrer and APIs in Google Cloud. |
| `VITE_WEATHER_API_KEY` | Weather feature | Public browser key used by the destination weather UI. |
| `VITE_PEXELS_API_KEY` | Gallery feature | Public browser key used by the Pexels destination gallery. |
| `EMAIL_USER`, `EMAIL_PASS` | Email notifications | Gmail SMTP account and app password. Email connection is checked at server startup; hotel confirmation emails are best-effort. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | SMS OTP | Twilio credentials and sender number required for production SMS OTP. |
| `ALLOW_DEV_OTP` | Development only | Must not be `true` in production. When SMS credentials are absent and this is `true`, OTPs are printed to server logs. |
| `UNSPLASH_ACCESS_KEY` | Unsplash image search | Optional server-side key for the existing hotel photo search integration; not required for internal booking/payment. |
| `HOTEL_SUPPLIER_MODE` | External supplier integration | `disabled` by default; set to `mock`, `evaluation`, or `production` only when intentionally enabling that mode. Mock mode is rejected in production. |
| `HOTELBEDS_API_KEY` | Hotelbeds evaluation/production | Server-only Hotelbeds API key. Obtain it from an approved Hotelbeds developer account. |
| `HOTELBEDS_API_SECRET` | Hotelbeds evaluation/production | Server-only Hotelbeds API secret used to sign supplier requests. Never expose it to frontend builds or logs. |

`allowedOrigins` is currently a code-level list, not an environment variable. Add each exact HTTPS frontend origin (scheme and hostname, no path) to the list before deploying that frontend. The origin check protects hotel-changing routes; CORS also uses this list.

## Additive SQLite migration and rollback

There is no standalone migration command. On startup, the backend creates the new `hotel_inventory`, `hotel_room_types`, `hotel_reservations`, `hotel_payments`, `hotel_payment_attempts`, `hotel_cancellations`, and `hotel_refunds` tables if absent; adds nullable hotel-booking columns to `bookings` only when missing; creates indexes; and seeds the two internal properties only if their stable inventory keys are absent. This hotel migration does not delete existing users or booking rows. The existing startup initializer also fills `users.updated_at` where it is null. The project has no prior normalized hotels table to migrate: existing discovery results come from Google Places, and historical bookings remain in `bookings` without consuming new room inventory.

The migration is additive and safe to rerun after an interrupted startup, but the schema changes are not wrapped in one transaction. Take and verify a backup before the first upgraded startup:

1. Stop the backend using the hosting platform's process controls so SQLite is not being written.
2. From the `server` directory, copy the database to a protected location outside the deployment bundle:

   ```powershell
   Copy-Item .\travel.db D:\TravelHubBackups\travel.db.before-hotel-inventory.bak
   Get-FileHash D:\TravelHubBackups\travel.db.before-hotel-inventory.bak
   ```

3. Keep the backup private and retain it according to your data-retention policy. Do not put database backups in source control or a public web directory.
4. Start the new backend once and check startup logs, the health endpoint, the hotel inventory API, and admin access before opening checkout.

If startup fails before accepting traffic, stop the backend, restore the pre-migration file to `server/travel.db`, and start the previous release. PowerShell restore example (adjust the backup location):

```powershell
Copy-Item D:\TravelHubBackups\travel.db.before-hotel-inventory.bak .\travel.db -Force
```

Because the migration is additive, a normal code rollback can usually keep the migrated database in place. Do not restore an old backup after new bookings/payments have been accepted: that would erase those later records. Stop traffic and reconcile/export any post-backup booking/payment changes before choosing a data restore. Test the restore procedure on a separate copy before a production change window.

The supplier migration is also additive. It adds supplier-identification and price fields to `bookings` and creates `hotel_supplier_offers`, `hotel_supplier_bookings`, and `hotel_supplier_cancellations`. It does not rewrite existing bookings, internal inventory, payments, or refunds. Keep the same backup/restore precautions for the first upgraded startup.

## Admin inventory and zero-stock behavior

Set `HOTEL_ADMIN_EMAILS` to one or more email addresses already attached to TravelHub accounts. Sign in as one of those accounts and open `/admin/hotel-inventory`. The UI is inside the authenticated app; the backend independently checks the authenticated account's database email on both admin endpoints. Other signed-in users receive `403`; missing admin configuration returns `503`.

Puri Candikuning Resort and Banyan Resort are seeded inactive with zero rooms and no price. Google Places listings are browse-only. Public hotel inventory omits zero-stock or inactive room types, and the server rejects a hold if a room type is inactive, price is zero, or stock is zero. Enter only verified room counts and nightly rates. The admin API will reject a reduction below rooms already held/booked for overlapping dates.

## Razorpay Test Mode setup

1. In the Razorpay Dashboard, switch to **Test Mode** and generate Test API keys. Put the Test key ID in `RAZORPAY_KEY_ID` and its matching secret in `RAZORPAY_KEY_SECRET` on the backend. Do not use Live Mode keys for this run. The server persists the amount from the inventory-backed reservation; the browser cannot set the payable amount.
2. Configure `JWT_SECRET`, `HOTEL_ADMIN_EMAILS`, and the frontend's `VITE_API_URL`. Start the persistent backend and frontend. Confirm the backend health endpoint responds and `GET /hotel-inventory` returns no bookable properties before stock is configured.
3. Sign in with an administrator and configure one room type with a verified test rate and positive room count. Sign in as a regular account, open that internal hotel, choose future check-in/check-out dates, and continue to checkout.
4. In Razorpay Checkout, use a test payment instrument from Razorpay's official [Test Cards and Payment Details](https://razorpay.com/docs/payments/payments/test-card-details/). For the simulated card flow, use any future expiry and random CVV; the mock bank accepts a random 4–10 digit OTP for success and an OTP shorter than 4 digits to simulate failure. These details work only with Test Mode keys and do not move real money. Use the current Razorpay documentation for card numbers and supported methods rather than copying old test values into application code.
5. On success, verify the server has fetched the matching paid order and captured payment, the UI navigates to the mailbox, and the booking is `confirmed`. On failure, verify no booking is confirmed; only a provider-confirmed failed payment releases its hold immediately, otherwise the 15-minute expiry sweep releases it.

## Test-mode refund and webhook procedure

Refundable cancellation is currently available only when requested at least 24 hours before check-in. Use a future stay that satisfies this cutoff.

1. Deploy the backend to a reachable HTTPS staging URL. Razorpay cannot deliver webhooks to `localhost`; use a reachable staging host. For local webhook testing, follow Razorpay's [webhook testing guidance](https://razorpay.com/docs/webhooks/validate-test/) and use a supported secure tunnel.
2. In the Razorpay Dashboard with **Test Mode** selected, open **Account & Settings → Webhooks → Add New Webhook**. Set the URL to `https://<backend-host>/razorpay/webhook`, enter a new webhook secret, and subscribe to `refund.processed` and `refund.failed`. Put the exact same secret in the backend's `RAZORPAY_WEBHOOK_SECRET`. It must not be the API key secret.
3. Complete a successful Test Mode booking, open `/mailbox`, and cancel it while it is still more than 24 hours before check-in. The server requests a test refund. While Razorpay reports a pending refund, the booking remains `cancellation_pending` and continues to hold inventory.
4. Check Razorpay's Test Mode refund record and webhook delivery log. A valid `refund.processed` event should change the booking to `cancelled` and the refund/payment statuses to processed/refunded. A `refund.failed` event should restore the booking/payment to confirmed/captured and leave the room reserved. Confirm the corresponding refund status in the mailbox.
5. Verify the webhook delivery returns a 2xx response. The endpoint validates `X-Razorpay-Signature` against the original raw request body; do not JSON-parse/re-serialize the body in a proxy before signature validation.

For provider setup details, see Razorpay's official [Node.js integration steps](https://razorpay.com/docs/payments/server-integration/nodejs/integration-steps/), [webhook setup](https://razorpay.com/docs/webhooks/setup-edit-payments/), [webhook validation/testing](https://razorpay.com/docs/webhooks/validate-test/), and [refund events](https://razorpay.com/docs/payments/refunds/subscribe-to-webhooks/).

## Booking history API

`GET /mailbox/bookings` requires the authenticated HTTP-only session cookie and always scopes results to that account. It accepts `page` (default `1`), `pageSize` (default `10`, maximum `100`), `search` (hotel-name prefix or exact booking ID), `hotel` (hotel-name prefix), `status`, `sort` (`newest` or `oldest`, by booking creation time), and inclusive stay-date bounds `checkInFrom`, `checkInTo`, `checkOutFrom`, and `checkOutTo` in `YYYY-MM-DD` format. Search and filters can be combined. The response includes only the requested page plus `totalCount`, `currentPage`, `totalPages`, and `pageSize`; invalid query values return `400`.

## Hotelbeds supplier integration

The external supplier adapter is separate from TravelHub's internal inventory and Razorpay reservation/payment flow. The provider interface is in `suppliers/supplierInterface.js`; Hotelbeds request/auth/response mapping is in `suppliers/providers/hotelbedsAdapter.js`. The integration uses Hotelbeds' documented Booking API operations (`POST /hotels`, `POST /checkrates`, `POST /bookings`, booking retrieval, and cancellation) and Content API hotel details. Google Places remains discovery-only and is never used as bookable inventory.

### Access and modes

Hotelbeds inventory is disabled unless `HOTEL_SUPPLIER_MODE` is deliberately configured. Obtain an API key and secret through Hotelbeds' official [developer portal](https://developer.hotelbeds.com/); public API documentation alone does not grant inventory, commercial terms, production credentials, or permission to book. Start with Hotelbeds-issued evaluation credentials and follow its current certification/production approval requirements. The evaluation guide reviewed for this integration specifies a limited request quota (50 requests/day); confirm the current limit in the account documentation. Do not use another party's credentials.

- `disabled`: default; no supplier calls or external bookings.
- `mock`: local/test-only simulated data, rejected when `NODE_ENV=production`. The UI labels every result and booking as simulation; it never contacts Hotelbeds.
- `evaluation`: sends requests to Hotelbeds' test environment. Evaluation bookings are explicitly marked as evaluation-only and are not real property reservations or charges.
- `production`: sends real requests using live Hotelbeds credentials. Enabling this mode can create/cancel real supplier reservations; it requires commercial approval, persistent hosting, monitoring, and an operator-approved release. This project has not been deployed or certified for production.

Set `HOTEL_SUPPLIER_MODE=evaluation`, `HOTELBEDS_API_KEY`, and `HOTELBEDS_API_SECRET` on the backend only after receiving evaluation credentials. Do not put keys in `VITE_` variables, frontend `.env` files, source control, or issue reports. Without credentials, supplier routes return disabled status and do not silently substitute sample rates.

### Search, price, booking, and cancellation behavior

The Hotels page geocodes the entered destination and submits dates, adults per room, and room count. The server validates that input, searches Hotelbeds, and stores the supplier rate key server-side with an app-level 10-minute offer lifetime. Hotelbeds hotel images/address/content are fetched from the Content API when the customer asks to load hotel details. Offers are user-scoped; all supplier booking and retrieval routes require the authenticated session and only expose that user's own records.

Before creating a booking, the backend rechecks the Hotelbeds rate and availability. A changed price, currency, room, payment type, taxes, price breakdown, or cancellation policy is returned to the frontend and requires another explicit customer action before a subsequent booking attempt. A fresh check is performed again for that action. Supplier booking attempts are single-use: ambiguous network/API outcomes are stored as `unknown` and are not retried automatically, to avoid duplicate reservations. Reconcile such a record with Hotelbeds support before taking any action.

The supplier booking confirmation total is compared with the last customer-approved rate. A supplier-confirmed mismatch is recorded at the supplier-reported amount and shown as an exception; contact support and do not retry. If a supplier response does not provide a conclusive confirmation and total, the attempt is stored as `unknown` for reconciliation.

The adapter currently accepts only rates whose supplier payment type is `AT_HOTEL`. The customer pays the property according to the supplier's terms; TravelHub does not charge it through Razorpay. Rates marked `AT_WEB` are rejected because there is no approved Hotelbeds settlement/card-data flow in this application. Do not assume Razorpay can pay Hotelbeds or collect/store supplier card details. Cancellation is sent to Hotelbeds and recorded; any cancellation fee or refund is governed by the supplier booking/rate/payment terms. Supplier refunds are not Razorpay refunds and are not initiated by TravelHub.

The authenticated endpoints are mounted under `/hotel-suppliers`: `GET /status`, `POST /search`, `GET /offers/:offerId`, `POST /offers/:offerId/recheck`, `POST /offers/:offerId/book`, `GET /bookings/:bookingId`, and `POST /bookings/:bookingId/cancel`. Internal hotel booking/payment endpoints continue to use the existing inventory and Razorpay lifecycle.

### Safe validation

Run `npm test` in `server` for isolated tests with SQLite and stubbed adapters. Those tests must not use Hotelbeds credentials or send real supplier requests. Local mock mode is visibly simulated and must not be used for customer bookings. Evaluation calls require valid Hotelbeds-issued evaluation credentials and consume the account's evaluation quota; run them only after access is granted and with explicit approval. Never run production searches/bookings/cancellations as a test.

## Automated checks

Run backend tests from this directory:

```powershell
npm test
```

The tests use isolated SQLite databases and never create real Razorpay orders, payments, or refunds. They cover additive migration preservation, zero inventory, date overlap and checkout boundaries, concurrent last-room requests across separate SQLite connections, hold expiry, payment validation, per-user ownership, cancellations, refund transitions, webhook signatures, and authentication/origin middleware.
