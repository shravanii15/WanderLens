"use strict";
// The itinerary, saved trips, sharing, and app start.

let map, layer;
let focusDay = 0; // null shows every day

const dayName = (iso, style = "long") => new Date(`${iso}T12:00`)
  .toLocaleDateString(undefined, { weekday: style, month: "short", day: "numeric" });

function setTrip(out, { tripId = null, shared = false, dirty = false } = {}) {
  Object.assign(state, { trip: out.trip, plan: out.plan, hotel: out.hotel ?? state.hotel, tripId, shared, dirty });
  focusDay = 0;
  stopPlaying();
  persist();
}

async function makePlan() {
  const ids = [...new Set(state.matches.map((m) => m.chosen).filter(Boolean))];
  if (!ids.length) throw new Error("Pick at least one match first.");
  if (!$("start").value) throw new Error("Choose your first day.");
  fx.work("route", "Building your days", "Grouping nearby places and checking opening hours");
  const request = {
    place_ids: ids, start_date: $("start").value,
    days: Math.min(7, Math.max(1, Number($("days").value) || 1)),
    pace: $("pace").value, hotel_id: state.hotel?.place_id ?? null,
  };
  let plan;
  try {
    // shown for at least a moment so the screen does not just flash
    [plan] = await Promise.all([api("POST", "/api/plan", request), new Promise((done) => setTimeout(done, 900))]);
  } finally {
    fx.done();
  }
  const trip = {
    city: $("city").value, start_date: request.start_date, pace: request.pace, hotel_id: request.hotel_id,
    days: plan.days.map((d) => d.stops.map((s) => s.place.place_id)),
  };
  setTrip({ trip, plan, hotel: state.hotel }, { dirty: true });
  show("plan");
  // kept at once, so nothing is lost by forgetting to press Save
  if (saving) await saveTrip().catch((error) => status(`Not saved yet: ${error.message}`));
}

function stopCard(stop, d) {
  const verified = !/not verified/i.test(stop.hours_note);
  const photo = cover(stop.place);
  photo.append(el("figcaption", {}, el("span", { className: "time", textContent: `${stop.arrive} – ${stop.leave}` }),
    el("strong", { textContent: stop.place.name })));
  const body = el("div", { className: "stop-body" },
    ...(stop.fixed ? [el("span", { className: "badge ok", textContent: "Your time" }), " "] : []),
    el("span", { className: verified ? "badge ok" : "badge", textContent: stop.hours_note }));
  if (stop.warning) body.append(" ", el("span", { className: "badge warn", textContent: stop.warning }));
  const nearby = el("div", { className: "near-row" }, el("span", { textContent: "Near here:" }), ...ALONG.map(([mark, label, filter]) => {
    const node = el("button", { className: "ghost", textContent: `${mark} ${label}` });
    node.onclick = () => findNearby(label, filter, [stop.place.lat, stop.place.lon]);
    return node;
  }));
  body.append(nearby, walkButton(stop.place), goButton(stop.place), el("small", { className: "links" }, link(stop.place.source_url, "source"),
    ...(stop.place.website ? [" · ", link(stop.place.website, "website")] : [])));
  const card = el("div", { className: "stop" }, photo, body);
  card.style.setProperty("--day", DAY_COLORS[d]);
  return card;
}

function mapsLink(stops) {
  const point = (s) => `${s.place.lat},${s.place.lon}`;
  const params = new URLSearchParams({ api: "1", destination: point(stops.at(-1)), travelmode: "walking" });
  if (stops.length > 1) params.set("waypoints", stops.slice(0, -1).map(point).join("|"));
  return `https://www.google.com/maps/dir/?${params}`;
}

function renderPlan() {
  $("plan-empty").hidden = !!state.plan;
  $("plan-body").hidden = !state.plan;
  if (!state.plan) return;
  const { days, skipped } = state.plan;
  const stops = days.reduce((sum, day) => sum + day.stops.length, 0);
  $("plan-title").textContent = state.trip.city || "Your trip";
  $("plan-sub").textContent = `${dayName(days[0].date, "short")} · ${plural(days.length, "day")} · ${plural(stops, "stop")}`;
  $("shared-note").hidden = !state.shared;
  $("save").hidden = state.shared || !saving;
  $("save").disabled = !state.dirty;
  $("save").textContent = state.dirty ? "Save" : "Saved";
  $("share").hidden = !saving;
  $("edit").hidden = state.shared;
  $("replan").hidden = state.shared;
  $("edit").textContent = "✏️ Change my trip";
  if (focusDay !== null && focusDay >= days.length) focusDay = 0;

  const chip = (label, value) => {
    const button = el("button", { textContent: label, className: focusDay === value ? "on" : "" });
    button.onclick = () => { focusDay = value; renderPlan(); };
    return button;
  };
  $("day-chips").replaceChildren(...days.map((day, i) => chip(`Day ${i + 1}`, i)), chip("All", null));

  const written = !!state.trip.agenda?.length; // your own itinerary is laid out as you wrote it
  $("written").hidden = written;
  $("replan").hidden = state.shared || written;
  const blocks = written ? agendaBlocks(days) : days.flatMap((day, d) => {
    if (focusDay !== null && focusDay !== d) return [];
    const items = day.stops.flatMap((stop, n) => [
      ...(stop.travel_mode ? [el("div", { className: "leg",
        textContent: `About ${stop.travel_minutes} min ${stop.travel_mode === "walk" ? "on foot" : "by transit or taxi"}${rushHour(day.date, stop) ? " · rush hour, allow extra" : ""}` })] : []),
      stopCard(stop, d),
    ]);
    const directions = link(day.stops.length ? mapsLink(day.stops) : "", "Open this day in Google Maps");
    directions.className = "directions";
    return [el("div", {},
      el("h3", { textContent: dayName(day.date) }),
      seasonCard(day.date),
      ...eventCards(day),
      ...(items.length || day.events?.length ? items : [el("p", { className: "card hint", textContent: "Nothing planned. A free day." })]),
      ...(day.stops.length ? [ticketButton(d), directions] : []))];
  });
  if (skipped.length) {
    blocks.push(el("div", { className: "card" }, el("h3", { textContent: "Left out" }),
      ...skipped.map((s) => el("p", { textContent: `${s.place.name}: ${s.reason}` }))));
  }
  $("plan").replaceChildren(...blocks);
  drawMap(days);
  loadSeason(days);
}

// flights, trains and check-ins, word for word
const eventCards = (day) => (day.events ?? []).map((event) =>
  el("p", { className: "card event" }, el("strong", { textContent: event.time ? `✈️ ${event.time} ` : "✈️ " }), event.text));

// Weather, holidays and weekends for the trip dates, fetched once per trip and city.
let season = { key: "", days: [] };

async function loadSeason(days) {
  const first = days.flatMap((day) => day.stops)[0]?.place;
  if (!first) return;
  const key = `${first.place_id}|${days[0].date}|${days.length}`;
  if (season.key === key) return season.ready;
  season = { key, days: [] };
  season.ready = fetchSeason(key, first, days);
  return season.ready;
}

async function fetchSeason(key, first, days) {
  try {
    season.days = await api("POST", "/api/season", { at: [first.lat, first.lon], start_date: days[0].date, days: days.length });
    await liveForecast(first, season.days);
  } catch {
    season.key = ""; // try again next time the plan is shown
    return;
  }
  if (season.key === key) renderPlan();
}

async function liveForecast(at, days) {
  if (days.every((day) => day.kind === "forecast")) return;
  const query = new URLSearchParams({ latitude: at.lat.toFixed(3), longitude: at.lon.toFixed(3), timezone: "auto",
    forecast_days: 16, daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max" });
  const data = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`).then((r) => r.json()).catch(() => null);
  for (const day of days) {
    const i = data?.daily?.time.indexOf(day.date) ?? -1;
    if (i < 0 || data.daily.temperature_2m_max[i] == null) continue;
    Object.assign(day, { kind: "forecast", high: data.daily.temperature_2m_max[i], low: data.daily.temperature_2m_min[i],
      rain_chance: data.daily.precipitation_probability_max[i] });
  }
}

const degrees = (c) => `${Math.round(c * 9 / 5 + 32)}°F / ${Math.round(c)}°C`;

function seasonCard(date) {
  const day = season.days.find((d) => d.date === date);
  if (!day || (day.kind === "none" && !day.notes.length && !day.events.length)) return "";
  const card = el("div", { className: "season" });
  if (day.kind !== "none") {
    card.append(el("strong", { textContent: `${day.kind === "forecast" ? "Forecast" : "Usual for this week"}: ${degrees(day.high)}` }),
      el("small", { textContent: `Low ${degrees(day.low)}${day.rain_chance == null ? "" : ` · ${day.rain_chance}% ${day.kind === "forecast" ? "chance of rain or snow" : "of days had rain or snow"}`}` }),
      el("small", {}, link("https://open-meteo.com/", "Weather data by Open-Meteo.com")));
  }
  card.append(...day.events.map((e) => el("p", {}, el("strong", { textContent: `${e.name}. ` }), `${e.note} `, link(e.source, "source"))),
    ...day.notes.map((note) => el("p", { textContent: note })));
  return card;
}

function rushHour(date, stop) {
  const weekday = new Date(`${date}T12:00`).getDay() % 6 !== 0;
  return stop.travel_mode !== "walk" && weekday && stop.arrive >= "16:00" && stop.arrive < "20:00";
}

function drawMap(days) {
  if (!window.L) return;
  if (!map) {
    map = L.map("map", { scrollWheelZoom: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "© OpenStreetMap contributors",
    }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }
  layer.clearLayers();
  const all = [];
  days.forEach((day, d) => {
    if (focusDay !== null && focusDay !== d) return;
    const points = day.stops.map((s) => [s.place.lat, s.place.lon]);
    all.push(...points);
    if (points.length > 1) L.polyline(points, { color: DAY_COLORS[d], weight: 4, dashArray: "6 7", className: "flow-line" }).addTo(layer);
    day.stops.forEach((s, n) => {
      const badge = el("span", { textContent: n + 1 });
      badge.style.background = DAY_COLORS[d];
      L.marker(points[n], { icon: L.divIcon({ className: "pin", html: badge, iconSize: [26, 26] }) })
        .bindPopup(el("span", { textContent: s.place.name })).addTo(layer);
    });
  });
  map.invalidateSize();
  if (all.length) map.fitBounds(all, { padding: [30, 30], maxZoom: 15, animate: false });
}

// Choose days and order again, so a changed forecast can move outdoor places.
async function replan() {
  // times from your own itinerary are not ours to rearrange
  if (Object.keys(state.trip.times ?? {}).length) return status("This plan follows the times in your itinerary. Use Change my trip.");
  if (!confirm("Re-plan this trip? Your own ordering will be replaced.")) return;
  const ids = [...state.trip.days.flat(), ...state.plan.skipped.map((s) => s.place.place_id)];
  const plan = await api("POST", "/api/plan", {
    place_ids: [...new Set(ids)], start_date: state.trip.start_date, days: state.trip.days.length,
    pace: state.trip.pace, hotel_id: state.trip.hotel_id,
  });
  const trip = { ...state.trip, days: plan.days.map((d) => d.stops.map((s) => s.place.place_id)) };
  season = { key: "", days: [] };
  setTrip({ trip, plan, hotel: state.hotel }, { tripId: state.tripId, dirty: true });
  renderPlan();
  status("Plan updated. Save to keep it.");
}

async function saveTrip() {
  const id = state.tripId;
  const result = await api(id ? "PUT" : "POST", id ? `/api/trips/${id}` : "/api/trips", state.trip);
  state.tripId = result.trip_id;
  state.dirty = false;
  persist();
  renderPlan();
}

async function shareTrip() {
  if (!state.shared && (state.dirty || !state.tripId)) await saveTrip();
  let url = location.href;
  if (!state.shared) {
    const { share_id } = await api("POST", `/api/trips/${state.tripId}/share`);
    url = `${location.origin}/?share=${share_id}`;
  }
  if (navigator.share) {
    await navigator.share({ title: `${state.trip.city} trip`, url }).catch(() => {});
  } else {
    await navigator.clipboard.writeText(url);
    status("Link copied.");
  }
}

async function renderTrips() {
  const box = $("trips");
  if (!saving) return box.replaceChildren(el("p", { className: "card hint", textContent: "Saving is not set up on this server yet." }));
  const trips = await api("GET", "/api/trips");
  if (!trips.length) return box.replaceChildren(el("p", { className: "card hint", textContent: "No saved trips yet. Save a plan and it lands here." }));
  box.replaceChildren(...trips.map((trip) => {
    const open = el("button", { className: "open" },
      el("strong", { textContent: trip.city || "Trip" }), el("br"),
      el("small", { textContent: `${dayName(trip.start_date, "short")} · ${trip.day_count} days · ${trip.stops} stops` }));
    open.onclick = () => busy(open, async () => {
      const out = await api("GET", `/api/trips/${trip.trip_id}`);
      setTrip({ ...out, plan: out.plan }, { tripId: trip.trip_id });
      state.hotel = out.hotel;
      show("plan");
    });
    const remove = el("button", { className: "remove", textContent: "✕", ariaLabel: `Delete ${trip.city} trip` });
    remove.onclick = () => {
      if (!confirm(`Delete your ${trip.city} trip?`)) return;
      busy(remove, async () => {
        await api("DELETE", `/api/trips/${trip.trip_id}`);
        if (state.tripId === trip.trip_id) Object.assign(state, { tripId: null, dirty: true });
        persist();
        await renderTrips();
      });
    };
    return el("div", { className: "trip" }, open, remove);
  }));
}

// Every timed thing in the trip, in one shape, whichever kind of plan it is.
function timedThings() {
  const when = (date, clock) => {
    // before 3 AM belongs to the night before, so it is the next calendar day
    const day = new Date(`${date}T12:00Z`);
    if (clock < "03:00") day.setUTCDate(day.getUTCDate() + 1);
    return `${day.toISOString().slice(0, 10)}T${clock}`;
  };
  return state.plan.days.flatMap((day, d) => (state.trip.agenda?.length
    ? state.trip.agenda.filter((item) => item.day === d && item.time).map((item) => ({
      title: item.title, start: when(day.date, item.time), end: item.end && when(day.date, item.end), where: item.where,
      notes: [item.details, item.then && `Then: ${item.then}`].filter(Boolean).join("\n") }))
    : day.stops.map((s) => ({
      title: s.place.name, start: when(day.date, s.arrive), end: when(day.date, s.leave), where: s.place.address, notes: s.place.source_url }))));
}

// The phone's own calendar rings even with this app closed, which a web app cannot do.
function exportCalendar() {
  const stamp = (at) => `${at.replace(/[-:]/g, "")}00`; // no time zone: the clock where you are
  const escape = (text) => text.replace(/([\\;,])/g, "\\$1").replace(/\n/g, "\\n");
  const now = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
  const events = timedThings().map((thing, n) => [
    "BEGIN:VEVENT", `UID:${state.trip.start_date}-${n}@wanderlens`, `DTSTAMP:${now}`,
    `DTSTART:${stamp(thing.start)}`, ...(thing.end && thing.end > thing.start ? [`DTEND:${stamp(thing.end)}`] : []),
    `SUMMARY:${escape(thing.title)}`, `LOCATION:${escape(thing.where)}`, `DESCRIPTION:${escape(thing.notes)}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escape(thing.title)}`, "TRIGGER:-PT30M", "END:VALARM", "END:VEVENT",
  ].join("\r\n"));
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//WanderLens//EN", ...events, "END:VCALENDAR", ""].join("\r\n");
  const anchor = el("a", { href: URL.createObjectURL(new Blob([ics], { type: "text/calendar" })), download: "wanderlens.ics" });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

// While the app is open, the next thing is announced a quarter of an hour ahead.
function remind() {
  if (!state.plan || state.shared || document.hidden) return;
  const now = Date.parse(localNow());
  for (const thing of timedThings()) {
    const minutes = Math.round((Date.parse(thing.start) - now) / 60000);
    const key = `wanderlens-told-${thing.start}-${thing.title}`;
    if (minutes < 0 || minutes > 15 || sessionStorage.getItem(key)) continue;
    sessionStorage.setItem(key, "1");
    notify("⏰", minutes ? `In ${minutes} min: ${thing.title}` : `Now: ${thing.title}`, thing.where || "Tap to see your plan.", () => show("plan"));
    return;
  }
}
setInterval(remind, 60000);
document.addEventListener("visibilitychange", () => setTimeout(remind, 1500));

async function start() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("wanderlens")) || {}; } catch { /* ignore */ }
  for (const [id, value] of Object.entries(saved.form || {})) if (value) $(id).value = value;
  if (!$("start").value) $("start").value = new Date(Date.now() + 3 * 864e5).toLocaleDateString("en-CA");
  for (const key of Object.keys(state)) if (saved[key] !== undefined) state[key] = saved[key];
  renderHotel();
  renderMentions();
  renderMatches();
  renderChoices();
  setStep(state.matches.length ? state.step : 1);
  loadHome().catch(() => status("Ideas could not load."));

  const shareId = new URLSearchParams(location.search).get("share");
  // open on your trip while one is coming up or running, Today otherwise
  const today = new Date().toLocaleDateString("en-CA");
  const home = () => (state.plan?.days.some((day) => day.date >= today) ? "plan" : "today");
  // the screens' own code is in the files after this one, so wait for them before drawing
  await new Promise((done) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", done) : done()));
  if (!shareId) open(home());

  const had = !!state.plan;
  await connect();
  if (shareId) {
    try {
      const out = await api("GET", `/api/shared/${encodeURIComponent(shareId)}`);
      Object.assign(state, { trip: out.trip, plan: out.plan, shared: true, tripId: null });
      return show("plan");
    } catch (error) {
      status(error.message);
      return open(home());
    }
  }
  await restoreTrip();
  if (!had && state.plan) open("plan");
  else if (state.plan && !$("view-plan").hidden) renderPlan(); // the Save button now knows the server
  saveLater();
}

// A broken copy on the phone is set aside once, and the saved trip comes back from the server.
function open(view) {
  try {
    show(view);
    sessionStorage.removeItem("wanderlens-reset");
  } catch (error) {
    if (sessionStorage.getItem("wanderlens-reset")) throw error;
    sessionStorage.setItem("wanderlens-reset", "1");
    localStorage.setItem("wanderlens-broken", localStorage.getItem("wanderlens") ?? "");
    localStorage.removeItem("wanderlens");
    location.reload();
  }
}

async function connect() {
  saving = await api("GET", "/api/config").then((c) => c.saving).catch(() => saving);
}

// A save that failed for want of signal is tried again when the app is back.
let retrying = false;
async function saveLater() {
  if (retrying || document.hidden) return;
  retrying = true;
  try {
    if (!saving) await connect();
    if (saving && state.dirty && state.trip && !state.shared) await saveTrip();
  } catch { /* still no signal: next time */ } finally {
    retrying = false;
  }
}
window.addEventListener("online", saveLater);
document.addEventListener("visibilitychange", () => (document.hidden ? persist() : saveLater()));
navigator.storage?.persist?.().catch(() => {});

// A phone can forget what a web app kept. The newest saved trip is brought back from the server.
async function restoreTrip() {
  if (!saving || state.plan || state.shared) return;
  try {
    const [latest] = await api("GET", "/api/trips");
    if (!latest) return;
    const out = await api("GET", `/api/trips/${latest.trip_id}`);
    state.hotel = out.hotel;
    setTrip(out, { tripId: latest.trip_id });
  } catch { /* offline: there is nothing to bring back yet */ }
}

$("make").onclick = (e) => busy(e.target, makePlan);
$("save").onclick = (e) => busy(e.target, async () => { await saveTrip(); notify("✅", "Trip saved", "You will find it under Trips.", () => show("trips")); });
$("share").onclick = (e) => busy(e.target, shareTrip);
$("calendar").onclick = exportCalendar;
$("written").onclick = () => showItinerary();
$("play-day").onclick = () => playDay(focusDay ?? 0);
$("day-movie").onclick = () => makeMovie(focusDay ?? 0);
$("replan").onclick = (e) => busy(e.target, replan);
$("edit").onclick = () => openEditor();
$("start-new").onclick = () => show("new");
for (const tab of document.querySelectorAll("nav button")) tab.onclick = () => show(tab.dataset.view);

start();
// A home screen app stays open for days, so it looks for a new version each time you come back.
if ("serviceWorker" in navigator) {
  const updating = !!navigator.serviceWorker.controller; // false on the very first visit
  navigator.serviceWorker.register("/sw.js").then((worker) => {
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) worker.update().catch(() => {});
    });
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!updating || $("update")) return;
    const button = el("button", { id: "update", textContent: "✨ Update ready. Tap to refresh" });
    button.onclick = () => location.reload();
    document.body.append(button);
  });
}
