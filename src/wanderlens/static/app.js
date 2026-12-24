"use strict";

const $ = (id) => document.getElementById(id);
const OCR_SRC = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
const MAX_PLACES = 25;

const state = { mentions: [], matches: [], hotel: null, plan: null };
let map, layer;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const link = (href, text) => el("a", { href, textContent: text, target: "_blank", rel: "noopener" });
const status = (message) => { $("status").textContent = message; };

async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === "string" ? error.detail : "Something went wrong.");
  }
  return response.json();
}

async function busy(button, task) {
  button.disabled = true;
  try {
    await task();
  } catch (error) {
    status(error instanceof TypeError ? "No connection. Try again." : error.message);
  } finally {
    button.disabled = false;
  }
}

function save() {
  const trip = {};
  for (const id of ["city", "start", "days", "pace", "hotel"]) trip[id] = $(id).value;
  try {
    localStorage.setItem("wanderlens", JSON.stringify({ trip, ...state }));
  } catch { /* private mode or full storage: the app still works */ }
}

function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("wanderlens")) || {}; } catch { /* ignore */ }
  for (const [id, value] of Object.entries(saved.trip || {})) if (value) $(id).value = value;
  if (!$("start").value) {
    const soon = new Date(Date.now() + 3 * 864e5);
    $("start").value = soon.toLocaleDateString("en-CA");
  }
  Object.assign(state, {
    mentions: saved.mentions || [], matches: saved.matches || [],
    hotel: saved.hotel || null, plan: saved.plan || null,
  });
  renderHotel();
  renderMentions();
  renderMatches();
  if (state.plan) renderPlan();
}

function addMentions(names) {
  const seen = new Set(state.mentions.map((m) => m.toLowerCase()));
  for (const name of names.map((n) => n.trim()).filter((n) => n.length >= 2)) {
    if (!seen.has(name.toLowerCase()) && state.mentions.length < MAX_PLACES) {
      state.mentions.push(name);
      seen.add(name.toLowerCase());
    }
  }
  renderMentions();
  save();
}

function renderMentions() {
  $("mentions").replaceChildren(...state.mentions.map((name, i) => {
    const input = el("input", { value: name, ariaLabel: "Place name" });
    input.onchange = () => { state.mentions[i] = input.value.trim(); save(); };
    const remove = el("button", { className: "secondary remove", textContent: "×", ariaLabel: `Remove ${name}` });
    remove.onclick = () => { state.mentions.splice(i, 1); renderMentions(); save(); };
    return el("li", {}, input, remove);
  }));
  $("find").disabled = state.mentions.length === 0;
}

async function readText(text) {
  const result = await post("/api/mentions", { text: text.slice(0, 10000) });
  if (result.kind === "link") {
    status("A link alone has no place names. Add a screenshot of the post, or paste its caption.");
  } else if (!result.mentions.length) {
    status("No place names found. Add them by name below.");
  } else {
    addMentions(result.mentions);
    status(`Found ${result.mentions.length}. Fix or remove any that are wrong.`);
  }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = el("script", { src, onload: resolve, onerror: () => reject(new Error("Could not load the text reader.")) });
    document.head.append(script);
  });
}

async function readPhotos(files) {
  status("Loading the text reader (first time takes longer)…");
  if (!window.Tesseract) await loadScript(OCR_SRC);
  const worker = await window.Tesseract.createWorker("eng");
  let text = "";
  try {
    for (let i = 0; i < files.length; i++) {
      status(`Reading screenshot ${i + 1} of ${files.length}…`);
      text += (await worker.recognize(files[i])).data.text + "\n";
    }
  } finally {
    await worker.terminate();
  }
  await readText(text);
}

async function findPlaces() {
  const names = state.mentions.filter(Boolean);
  state.matches = [];
  for (let i = 0; i < names.length; i++) {
    status(`Searching ${i + 1} of ${names.length}: ${names[i]}`);
    const options = await post("/api/places/search", { query: names[i], city: $("city").value });
    const chosen = options.length && options[0].confidence >= 0.6 ? options[0].place_id : "";
    state.matches.push({ query: names[i], options, chosen });
    renderMatches();
  }
  status("Check each match, then make your plan.");
  save();
}

function renderMatches() {
  $("matches-section").hidden = !state.matches.length;
  $("matches").replaceChildren(...state.matches.map((match) => {
    const box = el("div", { className: "match" }, el("strong", { textContent: match.query }));
    if (!match.options.length) {
      box.append(el("p", { className: "hint", textContent: "Not found on OpenStreetMap. Check the spelling above." }));
      return box;
    }
    const select = el("select", { ariaLabel: `Match for ${match.query}` },
      el("option", { value: "", textContent: "Not sure: pick one, or leave out" }),
      ...match.options.map((p) => el("option", {
        value: p.place_id,
        textContent: `${p.name}: ${p.address.split(",").slice(1, 4).join(",").trim()}`,
      })));
    select.value = match.chosen;
    const source = el("small");
    const update = () => {
      match.chosen = select.value;
      box.classList.toggle("unsure", !match.chosen);
      const place = match.options.find((p) => p.place_id === match.chosen);
      source.replaceChildren(...(place ? [link(place.source_url, "Source: OpenStreetMap")] : []));
    };
    select.onchange = () => { update(); save(); };
    update();
    box.append(select, source);
    return box;
  }));
}

function renderHotel() {
  const hotel = state.hotel;
  if (!hotel) return $("hotel-result").replaceChildren();
  const clear = el("button", { className: "secondary", textContent: "Remove hotel" });
  clear.onclick = () => { state.hotel = null; $("hotel").value = ""; renderHotel(); save(); };
  $("hotel-result").replaceChildren(
    el("p", { className: "hint" }, `${hotel.address} · `, link(hotel.source_url, "source")), clear);
}

async function makePlan() {
  const ids = [...new Set(state.matches.map((m) => m.chosen).filter(Boolean))];
  if (!ids.length) throw new Error("Pick at least one match first.");
  if (!$("start").value) throw new Error("Choose your first day.");
  status("Planning your days…");
  state.plan = await post("/api/plan", {
    place_ids: ids, start_date: $("start").value, days: Number($("days").value) || 1,
    pace: $("pace").value, hotel_id: state.hotel?.place_id ?? null,
  });
  renderPlan();
  save();
  status("");
  $("plan-section").scrollIntoView({ behavior: "smooth" });
}

const dayName = (iso) => new Date(`${iso}T12:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });

function mapsLink(stops) {
  const point = (s) => `${s.place.lat},${s.place.lon}`;
  const params = new URLSearchParams({ api: "1", destination: point(stops.at(-1)), travelmode: "walking" });
  if (stops.length > 1) params.set("waypoints", stops.slice(0, -1).map(point).join("|"));
  return `https://www.google.com/maps/dir/?${params}`;
}

function renderPlan() {
  const { days, skipped } = state.plan;
  $("plan-section").hidden = false;
  const blocks = days.map((day, i) => el("div", {},
    el("h3", { textContent: `Day ${i + 1}: ${dayName(day.date)}` }),
    ...(day.stops.length ? day.stops.map((s, n) => el("div", { className: "stop" },
      el("strong", { textContent: `${n + 1}. ${s.arrive} to ${s.leave} · ${s.place.name}` }),
      el("br"),
      el("small", {},
        s.travel_mode ? `About ${s.travel_minutes} min ${s.travel_mode === "walk" ? "on foot" : "by transit or taxi"} · ` : "",
        `${s.hours_note} · `, link(s.place.source_url, "source"),
        ...(s.place.website ? [" · ", link(s.place.website, "website")] : [])),
    )) : [el("p", { className: "hint", textContent: "Free day." })]),
    ...(day.stops.length ? [link(mapsLink(day.stops), "Open this day in Google Maps")] : []),
  ));
  if (skipped.length) {
    blocks.push(el("div", {}, el("h3", { textContent: "Left out" }),
      ...skipped.map((s) => el("p", { textContent: `${s.place.name}: ${s.reason}` }))));
  }
  $("plan").replaceChildren(...blocks);
  drawMap(days);
}

function drawMap(days) {
  if (!window.L) return;
  if (!map) {
    map = L.map("map");
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "© OpenStreetMap contributors",
    }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }
  layer.clearLayers();
  const colors = ["#0f766e", "#b45309", "#7c3aed", "#be123c", "#1d4ed8", "#4d7c0f", "#a21caf"];
  const all = [];
  days.forEach((day, i) => {
    const points = day.stops.map((s) => [s.place.lat, s.place.lon]);
    all.push(...points);
    if (points.length > 1) L.polyline(points, { color: colors[i], dashArray: "6 6" }).addTo(layer);
    day.stops.forEach((s, n) => L.circleMarker(points[n], { radius: 9, color: colors[i], fillOpacity: 0.8 })
      .bindPopup(el("span", { textContent: `Day ${i + 1}, stop ${n + 1}: ${s.place.name}` }))
      .addTo(layer));
  });
  if (all.length) setTimeout(() => { map.invalidateSize(); map.fitBounds(all, { padding: [30, 30], maxZoom: 15 }); });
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

$("read").onclick = (e) => busy(e.target, () => readText($("text").value));
$("photos").onchange = async (e) => {
  const files = [...e.target.files];
  if (files.length) await busy(e.target, () => readPhotos(files));
  e.target.value = "";
};
$("add").onclick = () => { addMentions([$("manual").value]); $("manual").value = ""; };
$("manual").onkeydown = (e) => { if (e.key === "Enter") $("add").click(); };
$("find").onclick = (e) => busy(e.target, findPlaces);
$("make").onclick = (e) => busy(e.target, makePlan);
$("calendar").onclick = exportCalendar;
$("hotel-find").onclick = (e) => busy(e.target, async () => {
  const query = $("hotel").value.trim();
  if (query.length < 2) throw new Error("Type a hotel name or address first.");
  const options = await post("/api/places/search", { query, city: $("city").value });
  if (!options.length) throw new Error("Hotel not found. Try its street address.");
  state.hotel = options[0];
  renderHotel();
  save();
  status("Hotel set. Check the address shown.");
});
for (const id of ["city", "start", "days", "pace", "hotel"]) $(id).onchange = save;

load();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
