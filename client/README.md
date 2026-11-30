# Travel Dashboard

## Setup

Install dependencies with `npm install`, then start the app with `npm run dev`.

Google Maps requires a `VITE_GOOGLE_MAPS_API_KEY` environment variable. Put it in a local `.env` file in this directory; do not commit that file. Without the key, the map page displays a setup message.

New trips require departure and return dates and can optionally include an estimated INR budget. Existing trips are preserved; use **Add dates to calendar** on an older trip to schedule it without creating a duplicate.

## Checks

- `npm run lint`
- `npm run build`
