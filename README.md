# WanderLens

Turn saved travel posts into a day-by-day plan on a map. Screenshot a reel or paste a caption,
check the places found, and get a route that respects opening hours.

Places and opening hours come from OpenStreetMap and link to their source. No AI model or
paid service is used in this version.

## Run

    python -m venv .venv
    .venv/Scripts/pip install -e ".[dev]"
    .venv/Scripts/python scripts/dev_server.py

Open http://127.0.0.1:8765. This starts a local Postgres inside `.cache/`.
Tests: `.venv/Scripts/pytest`. End-to-end: `python scripts/e2e.py http://127.0.0.1:8765`
(needs `playwright` and its WebKit browser).

## Features

- Read place names from screenshots on the phone, or from pasted captions.
- Confirm each match, with a link to its OpenStreetMap source.
- Day-by-day plan within opening hours, on a colour-coded map.
- Reorder, move between days or remove stops, with clashes flagged.
- Save trips, share a read-only link, export to calendar or Google Maps.

## Architecture

    phone (PWA, on-device OCR)
      -> FastAPI: extract -> match (Nominatim) -> plan (OR-Tools)
      -> Postgres: places, trips, plan_stops, with row-level security

Only the order of stops is stored. Times are recomputed from place data on each load.
There are no accounts: each browser holds a random key, and the server stores only its hash.

## Put it on your iPhone

1. Push this repo to GitHub.
2. Create a free project at neon.tech and copy its connection string.
3. In Render: New, then Blueprint, pick the repo (`render.yaml` uses the free plan) and paste the
   string as `DATABASE_URL`. Without it the app still plans trips but cannot save them.
4. Open the URL in Safari, tap Share, then Add to Home Screen.

The free service sleeps after 15 minutes, so the first load can take about a minute.

## How it works

1. Screenshots are read on the phone with Tesseract.js (English).
2. Simple rules suggest place names, which you can edit.
3. Each name is searched on OpenStreetMap; uncertain matches are left for you to choose.
4. OR-Tools assigns places to days within opening hours.

## Licence and credits

Copyright (c) 2026 Shravani. Free software under the GNU Affero General Public License v3 or
later (see `LICENSE`). If you run a changed version for others, you must publish your changes.

- Public transport directions: [Transitous](https://transitous.org/sources/), non-commercial use.
- Itinerary PDFs are opened on the phone with [pdf.js](https://mozilla.github.io/pdf.js/) (Apache 2.0).
- Accounts: email and password (scrypt) with a one-time recovery code, or Google sign-in when `GOOGLE_CLIENT_ID` is set.
- Call and guide voices: made once with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0).
- Places and map data: (c) OpenStreetMap contributors (ODbL).
- Walking map: [OpenFreeMap](https://openfreemap.org), (c) [OpenMapTiles](https://openmaptiles.org), drawn with MapLibre GL.
- Place stories: the English [Wikipedia](https://en.wikipedia.org), CC BY-SA 4.0.
- Weather: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0), non-commercial use.

## Limits

- Plan times are estimated from straight-line distance. Real transit steps are fetched on request.
- Visit lengths are fixed guesses by category.
- Some places have no opening hours on OpenStreetMap and are marked "not verified".
- Saved trips belong to one browser. Clearing its data loses access; share links still work.
- Place search uses the donated public Nominatim server
  ([usage policy](https://operations.osmfoundation.org/policies/nominatim/)): about one search a
  second for all users together, no search-as-you-type, and access can be blocked. More than a
  small group of users needs a different geocoder.
