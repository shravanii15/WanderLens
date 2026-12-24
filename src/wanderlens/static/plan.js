"use strict";
// The itinerary, saved trips, sharing, and app start.

let map, layer;
let focusDay = null; // null shows every day on the map

const dayName = (iso, style = "long") => new Date(`${iso}T12:00`)
  .toLocaleDateString(undefined, { weekday: style, month: "short", day: "numeric" });

function setTrip(out, { tripId = null, shared = false, dirty = false } = {}) {
  Object.assign(state, { trip: out.trip, plan: out.plan, hotel: out.hotel ?? state.hotel, tripId, shared, dirty });
  focusDay = null;
  persist();
}

async function makePlan() {
  const ids = [...new Set(state.matches.map((m) => m.chosen).filter(Boolean))];
  if (!ids.length) throw new Error("Pick at least one match first.");
  if (!$("start").value) throw new Error("Choose your first day.");
  status("Planning your days…", true);
  const request = {
    place_ids: ids, start_date: $("start").value,
    days: Math.min(7, Math.max(1, Number($("days").value) || 1)),
    pace: $("pace").value, hotel_id: state.hotel?.place_id ?? null,
  };
  const plan = await api("POST", "/api/plan", request);
  const trip = {
    city: $("city").value, start_date: request.start_date, pace: request.pace, hotel_id: request.hotel_id,
    days: plan.days.map((d) => d.stops.map((s) => s.place.place_id)),
  };
  setTrip({ trip, plan, hotel: state.hotel }, { dirty: true });
  status("");
  show("plan");
}

// Every manual change asks the server to re-time the days in the new order.
async function change(days) {
  const out = await api("POST", "/api/schedule", { ...state.trip, days });
  const left = state.plan.skipped;
  const keep = focusDay;
  setTrip({ ...out, plan: { ...out.plan, skipped: left } }, { tripId: state.tripId, dirty: true });
  focusDay = keep;
  renderPlan();
}

function stopCard(stop, d, n) {
  const move = (edit) => (event) => busy(event.target, async () => {
    const days = structuredClone(state.trip.days);
    edit(days);
    await change(days);
  });
  const swap = (a, b) => move((days) => { [days[d][a], days[d][b]] = [days[d][b], days[d][a]]; });
  const card = el("div", { className: "stop" },
    el("span", { className: "time", textContent: `${stop.arrive} – ${stop.leave}` }),
    el("strong", { textContent: `${n + 1}. ${stop.place.name}` }),
    el("small", {}, `${stop.hours_note} · `, link(stop.place.source_url, "source"),
      ...(stop.place.website ? [" · ", link(stop.place.website, "website")] : [])));
  card.style.setProperty("--day", DAY_COLORS[d]);
  if (stop.warning) card.append(el("br"), el("span", { className: "warn", textContent: `⚠ ${stop.warning}` }));
  if (!state.shared) {
    const up = el("button", { textContent: "↑", ariaLabel: `Move ${stop.place.name} earlier`, disabled: n === 0 });
    up.onclick = swap(n, n - 1);
    const down = el("button", { textContent: "↓", ariaLabel: `Move ${stop.place.name} later`, disabled: n === state.trip.days[d].length - 1 });
    down.onclick = swap(n, n + 1);
    const day = el("select", { ariaLabel: `Day for ${stop.place.name}` },
      ...state.trip.days.map((_, i) => el("option", { value: i, textContent: `Day ${i + 1}`, selected: i === d })));
    day.onchange = move((days) => { days[Number(day.value)].push(...days[d].splice(n, 1)); });
    const remove = el("button", { textContent: "✕", ariaLabel: `Remove ${stop.place.name}` });
    remove.onclick = move((days) => { days[d].splice(n, 1); });
    card.append(el("div", { className: "tools" }, up, down, day, remove));
  }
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
  $("plan-title").textContent = `${state.trip.city || "Your trip"} · ${days.length} ${days.length === 1 ? "day" : "days"}`;
  $("shared-note").hidden = !state.shared;
  $("save").hidden = state.shared || !saving;
  $("save").disabled = !state.dirty;
  $("save").textContent = state.dirty ? "Save trip" : "Saved ✓";
  $("share").hidden = !saving;

  const chip = (label, value) => {
    const button = el("button", { textContent: label, className: focusDay === value ? "on" : "" });
    button.onclick = () => { focusDay = value; renderPlan(); };
    return button;
  };
  $("day-chips").replaceChildren(chip("All days", null), ...days.map((day, i) => chip(dayName(day.date, "short"), i)));

  const blocks = days.flatMap((day, d) => {
    if (focusDay !== null && focusDay !== d) return [];
    const items = day.stops.flatMap((stop, n) => [
      ...(stop.travel_mode ? [el("div", { className: "leg",
        textContent: `↓ about ${stop.travel_minutes} min ${stop.travel_mode === "walk" ? "on foot" : "by transit or taxi"}` })] : [el("div", { className: "leg" })]),
      stopCard(stop, d, n),
    ]);
    return [el("div", {},
      el("h3", { textContent: `Day ${d + 1}: ${dayName(day.date)}` }),
      ...(items.length ? items : [el("p", { className: "hint", textContent: "Free day." })]),
      ...(day.stops.length ? [el("p", {}, link(mapsLink(day.stops), "Open this day in Google Maps"))] : []))];
  });
  if (skipped.length) {
    blocks.push(el("div", { className: "card" }, el("h3", { textContent: "Left out" }),
      ...skipped.map((s) => el("p", { textContent: `${s.place.name}: ${s.reason}` }))));
  }
  $("plan").replaceChildren(...blocks);
  drawMap(days);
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
    if (points.length > 1) L.polyline(points, { color: DAY_COLORS[d], weight: 3, dashArray: "6 7" }).addTo(layer);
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
  if (!trips.length) return box.replaceChildren(el("p", { className: "card hint", textContent: "No saved trips yet." }));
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
    const remove = el("button", { className: "secondary remove", textContent: "✕", ariaLabel: `Delete ${trip.city} trip` });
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

function exportCalendar() {
  const stamp = (date, time) => `${date.replaceAll("-", "")}T${time.replace(":", "")}00`;
  const escape = (text) => text.replace(/([\\;,])/g, "\\$1").replace(/\n/g, "\\n");
  const now = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
  const events = state.plan.days.flatMap((day) => day.stops.map((s) => [
    "BEGIN:VEVENT", `UID:${day.date}-${s.place.place_id}@wanderlens`, `DTSTAMP:${now}`,
    `DTSTART:${stamp(day.date, s.arrive)}`, `DTEND:${stamp(day.date, s.leave)}`,
    `SUMMARY:${escape(s.place.name)}`, `LOCATION:${escape(s.place.address)}`,
    `DESCRIPTION:${escape(s.place.source_url)}`, "END:VEVENT",
  ].join("\r\n")));
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//WanderLens//EN", ...events, "END:VCALENDAR", ""].join("\r\n");
  const anchor = el("a", { href: URL.createObjectURL(new Blob([ics], { type: "text/calendar" })), download: "wanderlens.ics" });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

async function start() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("wanderlens")) || {}; } catch { /* ignore */ }
  for (const [id, value] of Object.entries(saved.form || {})) if (value) $(id).value = value;
  if (!$("start").value) $("start").value = new Date(Date.now() + 3 * 864e5).toLocaleDateString("en-CA");
  for (const key of Object.keys(state)) if (saved[key] !== undefined) state[key] = saved[key];
  renderHotel();
  renderMentions();
  renderMatches();

  saving = await api("GET", "/api/config").then((c) => c.saving).catch(() => false);
  const shareId = new URLSearchParams(location.search).get("share");
  if (shareId) {
    try {
      const out = await api("GET", `/api/shared/${encodeURIComponent(shareId)}`);
      Object.assign(state, { trip: out.trip, plan: out.plan, shared: true, tripId: null });
      return show("plan");
    } catch (error) {
      status(error.message);
    }
  }
  show(state.plan ? "plan" : "new");
}

$("make").onclick = (e) => busy(e.target, makePlan);
$("save").onclick = (e) => busy(e.target, async () => { await saveTrip(); status("Trip saved."); });
$("share").onclick = (e) => busy(e.target, shareTrip);
$("calendar").onclick = exportCalendar;
for (const tab of document.querySelectorAll("nav button")) tab.onclick = () => show(tab.dataset.view);

start();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
