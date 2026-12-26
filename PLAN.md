# WanderLens: plan

Source of truth for scope: `Wanderlens project scope.pdf`. This plan follows it. Anything that differs is listed under "Proposed changes" and is **not decided** until approved.

Extra requirements: zero running cost, installable on a phone home screen, good enough that real travellers use it.

## 1. Constraints found (checked 24 Dec 2026)

| Finding | Effect | Source |
|---|---|---|
| Gemini free tier: content is used to improve Google products and may be read by human reviewers. | Conflicts with "photos and data stay private". | [Gemini terms](https://ai.google.dev/gemini-api/terms) |
| Gemini: apps offered to users in the EEA, UK or Switzerland must use the paid service. Users must be 18+. | A free Gemini key cannot serve a public app to European users. | [Gemini terms](https://ai.google.dev/gemini-api/terms) |
| Gemini free limits are small. Third-party reports vary widely, some as low as 20 requests a day on Flash. **Unverified**: check the limits page for the actual key. | Model calls must be rare and cached. | [report](https://imisofts.com/blog/gemini-api-free-tier-limits/) |
| iPhone web apps cannot be a share target. | "Tap Share" from a reel works on Android only. | [caniuse](https://caniuse.com/mdn-manifests_webapp_share_target) |
| The Instagram export appears to be mainly links. Sources disagree on whether captions are included. No video. | Speech-to-text and frame OCR have no input from links or exports. | [example](https://savedthat.app/blog/export-instagram-saved-posts) |
| OpenStreetMap public tiles forbid offline download and prefetch. | "Offline pack" cannot use them. | [tile policy](https://operations.osmfoundation.org/policies/tiles/) |
| Public Nominatim is for light use, needs an identifying User-Agent, and discourages bulk or periodic requests. About 1 request a second for the whole app. | Cache every lookup, queue imports, no search-as-you-type. | [policy](https://operations.osmfoundation.org/policies/nominatim/) |
| The public OSRM demo server has no guarantees and can be withdrawn. | Cache travel times, fall back to straight-line estimates. | [policy](https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy) |
| Render free: sleeps after 15 minutes (about 1 minute to wake), 0.1 CPU, 512 MB, no persistent disk. Free Postgres is deleted after its 30-day expiry and 14-day grace period. | No local Whisper or heavy worker. Do not use Render Postgres. | [Render docs](https://render.com/docs/free) |

## 2. Changes (approved 24 Dec 2026)

1. **Database:** Neon free Postgres in place of Render Postgres (BiteProof already uses it).
2. **AI provider:** put all model calls behind one adapter. Do on-device OCR and rule-based matching first, call a model only when needed, cache results. Choose the provider after checking the terms of free alternatives (not yet checked) for Europe and data use.
3. **Video:** process only files the user uploads (screen recording or saved video) and screenshots. Never download from Instagram or TikTok. Transcribe with a hosted free tier (Groq Whisper, free limits to be confirmed).
4. **iPhone:** if needed, offer an Apple Shortcut in the share sheet that sends the link to WanderLens, plus the Telegram bot.
5. **Worker:** a queue table processed inside the API service, not a separate paid worker.
6. **Tourist-trap check:** postpone. No free, permitted source of recent reviews has been identified.
7. **Offline pack:** save plan and opening hours offline first. Offline maps need a source that permits it.
8. **First use:** let people build a plan without signing up. Sign in only to save or sync.
9. **Release order:** put a small version in front of real users early (screenshot or pasted text to places to map), then add import routes and the optimiser.
10. **Help me now and city cards** (an addition to the scope): emergency numbers, nearest essentials from OpenStreetMap (Overpass, queried from the phone), directions to the hotel, and a New York card written by hand from official pages with a source on every line.
12. **Look and ideas:** logo, a photo feed of suggested places per city (names are a hand-picked list; ids and photos come from Wikidata and Wikimedia Commons), and a background the person chooses. API requests are rate limited.
11. **Photos:** Wikimedia Commons, only for the item OpenStreetMap links to the place, with author and licence shown.

13. **Get me there** (approved 25 Dec 2026): walk, transit and taxi with official New York fares,
    built ahead of the phase 1 accuracy tests. Road distance from the OSRM demo server, with a
    straight-line fallback. Mumbai and Delhi fares are next.

14. **Time of year** (approved 25 Dec 2026): Open-Meteo forecast or five-year averages (free for
    non-commercial use only, credit shown), outdoor places moved off wet forecast days, New York
    holidays with sources, weekend and rush-hour notes. No live traffic or crowd data.

15. **Day card** (25 Dec 2026): each day as one offline picture with addresses, closing times, travel,
    fares, warnings, hotel and emergency number.
    Re-plan button for a changed forecast. Indian holidays from the Supreme Court of India 2027
    calendar; New York marathon, tipping and tax from the organiser and NYC Tourism.

16. **Fun layer** (25 Dec 2026): passport stamps on the day card, sounds made on the phone, the
    phone's own voice, confetti, and "Play my day" flying the map between stops.

17. **Written itinerary** (25 Dec 2026): each day in words, hotel to hotel, with leave times,
    meals, weather and clothing. The hotel is now picked from a list and whole areas are refused.

18. **Open source and real directions** (approved 25 Dec 2026): licence changed to AGPL-3.0 so
    the app may use Transitous (open-source, non-commercial apps only; under 720 route requests
    a day, identified User-Agent, credit shown). Arrival plan from JFK, LGA or EWR to the hotel.

19. **Walk with me** (approved 25 Dec 2026): own walking map with the person's moving position,
    route and turns from Transitous, a chime on arrival, and a camera view with an arrow that
    uses the compass. It points the way; it does not recognise what the camera sees.

20. **Turning map** (approved 26 Dec 2026): the walking map moved to MapLibre GL with OpenFreeMap
    (free, no key, no request limit, no uptime promise). It tilts, turns with the compass and reads
    street names from the map. Leaflet stays for other maps and as the fallback.

21. **Compare and discover:** Get me there shows the ways side by side with cheapest, fastest and a
    pick that states its rule. Walks show photo pins for places along the route that have a
    Wikidata entry. No brand logos and no ratings.

22. **Daily use** (approved 26 Dec 2026): a Today tab with Home, Work and Gym saved on the phone,
    and "I'm hungry" / "Somewhere new", a random pick from OpenStreetMap within 800 m.

23. **Map looks** (approved 26 Dec 2026): Sunset, Matcha, Night and Classic colours, tilted or
    flat, remembered on the phone.

24. **Magic Lens** (approved 26 Dec 2026): labels over the camera point to places within 600 m that
    have a Wikidata entry; tapping reads the opening of the Wikipedia article aloud, with a link.
    Location and compass only. The picture is not analysed.

25. **Get me out of this** (approved 26 Dec 2026): a pretend incoming call with a scripted voice,
    a button to send your location link, the hotel and the emergency number. No real call.

26. **Trip Movie** (approved 26 Dec 2026): a day of the plan drawn on a canvas and recorded on the
    phone with a generated tune. Photo credits stay on screen; stamps only where collected. Your own
    photos can replace ours, per stop; they are kept in the phone's IndexedDB and never uploaded.

## 3. Stack

| Layer | Choice |
|---|---|
| App | PWA in vanilla JS (no build step), Leaflet and OpenStreetMap tiles; MapLibre and OpenFreeMap for walking |
| API | Python 3.12, FastAPI, Pydantic |
| AI | Provider adapter (see change 2); Tesseract.js on device |
| Places and routes | Nominatim, Overpass, OSRM, OR-Tools |
| Data | Neon Postgres with row-level security; DuckDB and dbt for reference data |
| Quality | pytest, ruff, dbt tests, GitHub Actions with an eval smoke test |
| Deploy | Docker on Render free web service |

## 4. Folder layout

Everything lives in this folder, including the virtual environment and package caches.

```
WanderLens/            (GitHub repo: wanderlens)
  src/wanderlens/
    api/               routes and request/response models
    ai/                model adapter, prompts, id guardrail
    ingest/            screenshots, export files, share target, video
    places/            Nominatim, Overpass, matching, cache
    planner/           clustering, travel times, OR-Tools
    db/                schema, migrations
    static/            PWA
  dbt/                 reference data
  eval/                labelled sets (dev and held-out), run command
  tests/
  .github/workflows/
```

## 5. Phase 1 tasks

**Week 1: foundation**
1. Repo, `.gitignore`, licence, CI running lint and tests.
2. FastAPI skeleton, health check, deploy to Render.
3. Trip context and database schema with row-level security.
4. PWA shell: installable, camera and upload button.
5. Input classifier.

**Weeks 2 to 3: core**
1. Screenshot and pasted-caption import.
2. Place mention extraction.
3. Entity resolution: Nominatim, fuzzy match, confidence, "which one did you mean?", duplicate merging.
4. Place facts with a source on each.
5. Planner with opening-hour windows and daily time budget.
6. Day-by-day map and list, reorder, share link.
7. Export-file upload and share target.
8. Test sets and first results table.

**Week 4:** live re-plan, "watch it here", export to maps and calendar.

**Done when:** works in the live demo, every fact links to its source, tests and eval run in CI, results table in README, short demo clip.

Phases 2 to 4 follow the scope document unchanged.

## 6. Repos

| Repo | Use |
|---|---|
| [Biteproof](https://github.com/shravanii15/Biteproof) | Phase 2: Menu X-Ray, USDA search, Taste Passport scoring. Has no licence file; add one if it is your repo. |
| [HYLinTbj/trip-planner](https://github.com/HYLinTbj/trip-planner) | Reference for OR-Tools time windows with OSM data. No licence, so read it but copy no code. |
| [morluto/rea](https://github.com/morluto/rea) | Not used. It reverse-engineers existing software and adds nothing to building this app. |

## 7. Answers and status

- Phone: iPhone. Users: US and India (UK dropped, approved 25 Dec 2026). First test city: New York.
- No model is used so far.
- Built: trip details, screenshot and caption import, place matching with sources, planner, map,
  reorder, saved trips (Postgres with row-level security), share links, calendar and Google Maps
  export, installable app, tests, CI.
- Deferred: OSRM (travel times are estimates), dbt reference data (needed from phase 2).
- Not built: Apple Shortcut, export-file import, video, live re-plan, evaluation set.
- Accounts and settings (requested 26 Dec 2026): email or Google sign-in, profile page,
  synced places and stamps. Google needs a free OAuth client id set on the host.
- One map screen for walking, driving (OSRM, no traffic) and transit (Transitous).
- Waiting on a free TomTom key for live traffic.
