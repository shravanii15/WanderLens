# WanderLens

Turn saved travel posts into a day-by-day plan on a map. Screenshot a reel or paste a caption,
check the places found, and get a route that respects opening hours.

Places and opening hours come from OpenStreetMap and link to their source. No AI model or
paid service is used in this version.

## Run

    python -m venv .venv
    .venv/Scripts/pip install -e ".[dev]"
    .venv/Scripts/uvicorn wanderlens.api:app --app-dir src

Open http://127.0.0.1:8000. Tests: `.venv/Scripts/pytest`. End-to-end: `scripts/e2e.py`.

## Put it on your iPhone

1. Push this repo to GitHub.
2. In Render: New, then Blueprint, pick the repo (`render.yaml` uses the free plan).
3. Open the URL in Safari, tap Share, then Add to Home Screen.

The free service sleeps after 15 minutes, so the first load can take about a minute.

## How it works

1. Screenshots are read on the phone with Tesseract.js (English).
2. Simple rules suggest place names, which you can edit.
3. Each name is searched on OpenStreetMap; uncertain matches are left for you to choose.
4. OR-Tools assigns places to days within opening hours.

## Limits

- Travel times are estimated from straight-line distance, not real transit data.
- Visit lengths are fixed guesses by category.
- Some places have no opening hours on OpenStreetMap and are marked "not verified".
- Trips are saved only on your phone.
- Place search uses the donated public Nominatim server
  ([usage policy](https://operations.osmfoundation.org/policies/nominatim/)): about one search a
  second for all users together, no search-as-you-type, and access can be blocked. More than a
  small group of users needs a different geocoder.
