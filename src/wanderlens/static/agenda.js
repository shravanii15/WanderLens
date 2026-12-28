"use strict";
// A fully written itinerary: every entry kept in its own words, pinned on the map where it can be,
// and editable. Saving puts the day back in time order and points out clashes.

const clockMinutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const asClock = (total) => {
  const t = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
const shortClock = (clock) => new Date(`2000-01-01T${clock}`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// The free search is shared and a phone may doze, so a failed lookup waits and tries again.
// null means it never got an answer, which is not the same as finding nothing.
async function searchPlace(query, city) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await api("POST", "/api/places/search", { query: query.slice(0, 120), city });
    } catch (error) {
      if (!/Too many/.test(error.message)) break;
      await new Promise((done) => setTimeout(done, 20000));
    }
  }
  return null;
}

// An upload half done is kept on the phone, and picks up where it stopped.
const DRAFT = "wanderlens-draft";
const keepDraft = (draft) => { try { localStorage.setItem(DRAFT, JSON.stringify(draft)); } catch { /* full or private */ } };
const dropDraft = () => localStorage.removeItem(DRAFT);

async function readAgenda(agenda, replacing, city = $("city").value) {
  $("city").value = city;
  const seen = new Map(); // the same address is looked up once
  keepDraft({ agenda, replacing, city });
  fx.work("radar", "Placing everything on the map", "A long itinerary takes a minute or two. You can close the app and come back.");
  let failures = 0;
  try {
    for (const [n, item] of agenda.items.entries()) {
      if (failures >= 8) break;
      if (item.options) continue;
      const query = `${item.where}|${item.title}`;
      if (!seen.has(query)) {
        fx.work("radar", `Finding ${item.title}`, `${n + 1} of ${agenda.items.length} on OpenStreetMap`);
        const found = await pinFor(item, city);
        failures = found ? 0 : failures + 1;
        if (!found) continue;
        seen.set(query, found);
      }
      Object.assign(item, structuredClone(seen.get(query)));
      keepDraft({ agenda, replacing, city });
    }
  } finally {
    fx.done();
  }
  for (const item of agenda.items) {
    item.options ??= [];
    item.chosen ??= "";
  }
  dropFarAway(agenda.items);
  checkAgenda(agenda, replacing);
}

function resumeDraft() {
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem(DRAFT)); } catch { /* unreadable: ignore it */ }
  if (draft?.agenda?.items) readAgenda(draft.agenda, draft.replacing, draft.city).catch((error) => status(error.message));
}

// Several ways of asking, best first. A wrong pin would send someone to the wrong door, so a
// street number has to match, and otherwise the result has to share a real word with the question.
function waysToAsk(item) {
  const parts = item.where.split(",").map((part) => part.trim()).filter(Boolean);
  const name = item.title.replace(/\s*Christmas spot$/i, "");
  const at = parts.findIndex((part) => /^\d+[A-Za-z]? [A-Za-z0-9]/.test(part));
  if (at >= 0) return { number: parts[at].match(/^\d+/)[0], queries: [item.where, parts.slice(at).join(", ")] };
  const airport = /\b(JFK|LGA|EWR)\b.*Terminal (\w+)/i.exec(item.where);
  const whole = item.where.includes("&") ? [name, item.where] : [item.where, name];
  const queries = [...(airport ? [`Terminal ${airport[2]} ${airport[1]} Airport`, `${airport[1]} Airport`] : []), ...whole, name.split(",")[0], parts[0], parts[0]?.split("&")[0].trim(), parts[1], name.split(" ").slice(0, 2).join(" ")];
  return { number: "", queries: [...new Set(queries.filter((query) => query && realWords(query).length && !query.includes("&")))] };
}

const realWords = (text) => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !["the", "new", "york", "and", "from"].includes(word));

async function pinFor(item, city) {
  const { number, queries } = waysToAsk(item);
  let seen = [], answered = false;
  const area = /\b(\d{3})\d{2}\b/.exec(item.where)?.[1];
  const elsewhere = (p) => {
    const found = /\b(\d{3})\d{2}\b/.exec(p.address)?.[1];
    return Boolean(area && found && found !== area);
  };
  for (const query of queries) {
    const options = await searchPlace(query, city);
    if (!options) continue;
    answered = true;
    const words = realWords(query);
    const near = options.filter((p) => !elsewhere(p));
    const good = near.find((p) => number
      ? new RegExp(`(^|[^0-9])${number}([^0-9]|$)`).test(p.address)
      : p.confidence >= 0.6 || realWords(p.name).some((word) => words.includes(word)));
    if (good) return { options, chosen: good.place_id };
    if (!seen.length) seen = options;
  }
  return answered ? { options: seen, chosen: "" } : null;
}

// A namesake in another city or country is not offered at all.
function dropFarAway(items) {
  const pins = items.map((item) => item.options.find((p) => p.place_id === item.chosen)).filter(Boolean);
  if (pins.length < 3) return;
  const middle = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const centre = [middle(pins.map((p) => p.lat)), middle(pins.map((p) => p.lon))];
  for (const item of items) {
    item.options = item.options.filter((p) => metres(centre, p.lat, p.lon) < 80000);
    if (item.options.some((p) => p.place_id === item.chosen)) continue;
    const words = realWords(`${item.title} ${item.where}`);
    item.chosen = item.options.find((p) => realWords(p.name).some((word) => words.includes(word)))?.place_id ?? "";
  }
}

// Nothing is taken on trust: each pin can be changed or removed before the plan is made.
function checkAgenda(agenda, replacing) {
  const box = openSheet("Check your itinerary");
  $("sheet").onclick = null;
  const start = el("input", { type: "date", ariaLabel: "First day", value: agenda.start_date ?? $("start").value });
  const rows = agenda.items.flatMap((item, n) => {
    const pick = el("select", { ariaLabel: `Map pin for ${item.title}` }, el("option", { value: "", textContent: "No map pin" }),
      ...item.options.map((p) => el("option", { value: p.place_id, textContent: `📍 ${p.name}: ${shortAddress(p)}` })));
    pick.value = item.chosen;
    pick.onchange = () => { item.chosen = pick.value; };
    const row = el("label", { className: "read-line" },
      el("small", { textContent: `${item.time ? shortClock(item.time) : ""} ${item.title}` }), pick);
    return n === 0 || agenda.items[n - 1].day !== item.day ? [el("h3", { textContent: `Day ${item.day + 1}` }), row] : [row];
  });
  const make = el("button", { textContent: "Lay it out for me" });
  make.onclick = () => busy(make, async () => {
    if (!start.value) throw new Error("Choose your first day.");
    const items = agenda.items.map(({ options, chosen, warning, ...item }) => ({ ...item, place_id: chosen || null }));
    const count = Math.max(...items.map((item) => item.day)) + 1;
    const stay = items.find((item) => item.place_id && /check.?in/i.test(item.title));
    if (stay) state.hotel = agenda.items.flatMap((item) => item.options).find((p) => p.place_id === stay.place_id) ?? state.hotel;
    const trip = {
      city: $("city").value, start_date: start.value, pace: $("pace").value, hotel_id: state.hotel?.place_id ?? null,
      days: Array.from({ length: count }, () => []), agenda: items, about: agenda.about.slice(0, count), extras: agenda.extras,
    };
    const out = await api("POST", "/api/schedule", trip);
    $("sheet")?.remove();
    dropDraft();
    season = { key: "", days: [] };
    setTrip(out, { tripId: replacing, dirty: true });
    show("plan");
    if (saving) await saveTrip().catch((error) => status(`Not saved yet: ${error.message}`));
    notify("✅", "Your itinerary is in", "Use Change my trip whenever plans move.");
  });
  const pinned = agenda.items.filter((item) => item.chosen).length;
  const again = el("button", { className: "ghost", textContent: "Search again for the ones with no pin", hidden: pinned === agenda.items.length });
  again.onclick = () => {
    for (const item of agenda.items) if (!item.chosen) { delete item.options; delete item.chosen; }
    $("sheet")?.remove();
    readAgenda(agenda, replacing).catch((error) => status(error.message));
  };
  box.replaceChildren(el("p", { className: "hint", textContent: `${agenda.items.length} things found, ${pinned} placed on the map. Check the pins, then the first day.` }),
    again, start, ...rows, make,
    el("button", { className: "text-button danger", textContent: "Throw this upload away", onclick: () => { if (confirm("Throw this upload away?")) { dropDraft(); $("sheet")?.remove(); } } }));
}

function entryCard(item, place, date) {
  const [today, time] = localNow().split("T");
  const now = date === today && item.time && item.end && time >= item.time && time < item.end;
  const body = el("div", {}, el("h4", { textContent: item.title }));
  if (item.warning) body.append(el("span", { className: "badge warn", textContent: item.warning }));
  if (item.where) body.append(el("small", { textContent: item.where }));
  if (item.details) body.append(el("details", {}, el("summary", { textContent: "Notes, booking and tips" }), el("p", { className: "pre", textContent: item.details })));
  if (place) body.append(el("div", {}, walkButton(place), goButton(place)));
  else if (item.where) body.append(el("small", {}, link(`https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: item.where })}`, "Find it in Google Maps")));
  const read = el("button", { className: "ghost go", textContent: "🔊 Read it to me" });
  read.onclick = () => { wakeVoice(); say([item.title, item.time && `at ${spokenTime(item.time)}`, item.details, item.then && `Then: ${item.then}`].filter(Boolean).join(". ")); };
  body.append(read);
  if (item.then) body.append(el("p", { className: "leg", textContent: `Then: ${item.then}` }));
  return el("div", { className: `card entry${now ? " now" : ""}` }, el("div", { className: "entry-time" },
    el("strong", { textContent: item.time ? shortClock(item.time) : "" }),
    el("small", { textContent: item.end ? `to ${shortClock(item.end)}` : "" })), body);
}

// The plan screen for a written itinerary.
function agendaBlocks(days) {
  const places = new Map(days.flatMap((day) => day.stops.map((s) => [s.place.place_id, s.place])));
  const blocks = days.flatMap((day, d) => {
    if (focusDay !== null && focusDay !== d) return [];
    const items = state.trip.agenda.filter((item) => item.day === d);
    const about = state.trip.about?.[d];
    return [el("div", {}, el("h3", { className: "agenda-day", textContent: dayName(day.date) }),
      seasonCard(day.date),
      ...(about ? [el("p", { className: "card event agenda-about", textContent: about })] : []),
      ...(items.length ? items.map((item) => entryCard(item, places.get(item.place_id), day.date))
        : [el("p", { className: "card hint", textContent: "Nothing planned. A free day." })]),
      ...(day.stops.length ? [ticketButton(d)] : []))];
  });
  return [...blocks, ...(state.trip.extras ?? []).map((extra) => el("details", { className: "card extra" },
    el("summary", { textContent: extra.title }), el("p", { className: "pre", textContent: extra.text })))];
}

// Change a written itinerary: every entry on one screen, on a copy, with one Save.
const EDITING = "wanderlens-edit";
function unsaved() {
  try { return JSON.parse(localStorage.getItem(EDITING)); } catch { return null; }
}

function editAgenda() {
  let draft = structuredClone({
    start_date: state.trip.start_date, count: state.trip.days.length,
    agenda: state.trip.agenda, about: state.trip.about ?? [],
  });
  const before = JSON.stringify(draft);
  const kept = unsaved();
  if (kept?.before === before) {
    draft = kept.draft;
    status("Your unsaved changes are back.");
  }
  const box = openSheet("Change my trip");
  const sheet = $("sheet");
  sheet.onclick = null; // a stray tap beside the sheet must not lose changes
  sheet.querySelector(".sheet-head button").onclick = () => {
    if (JSON.stringify(draft) !== before && !confirm("Leave without saving your changes?")) return;
    localStorage.removeItem(EDITING);
    sheet.remove();
  };
  const keep = () => {
    if (JSON.stringify(draft) !== before) localStorage.setItem(EDITING, JSON.stringify({ before, draft }));
  };
  sheet.addEventListener("change", keep);
  let shift = true;
  let open = null; // the entry being edited

  const button = (text, run, className = "ghost") => {
    const node = el("button", { className, textContent: text });
    node.onclick = run;
    return node;
  };
  const dateOf = (d) => new Date(Date.parse(`${draft.start_date}T12:00Z`) + d * 864e5).toISOString().slice(0, 10);
  const order = (item) => (item.time ? (clockMinutes(item.time) < 180 ? 1440 : 0) + clockMinutes(item.time) : 9999);
  const sorted = (d) => draft.agenda.filter((item) => item.day === d).sort((a, b) => order(a) - order(b));

  // moving a start time carries its end along, and, if asked, the rest of that day
  const retime = (item, value) => {
    const by = item.time && value ? clockMinutes(value) - clockMinutes(item.time) : 0;
    const later = shift && by ? sorted(item.day).filter((other) => other !== item && order(other) > order(item)) : [];
    for (const other of [item, ...later]) {
      if (other !== item && other.time) other.time = asClock(clockMinutes(other.time) + by);
      if (other.end && by) other.end = asClock(clockMinutes(other.end) + by);
    }
    item.time = value || null;
  };

  const field = (label, type, value, onchange, props = {}) => {
    const input = el(type === "textarea" ? "textarea" : "input", { ...(type === "textarea" ? {} : { type }), value: value ?? "", ariaLabel: label, ...props });
    input.onchange = () => onchange(input.value);
    return el("label", {}, label, input);
  };

  const pinFinder = (item) => {
    const input = el("input", { placeholder: "New place or address", ariaLabel: `New place for ${item.title}` });
    const found = el("div");
    const find = button("Find", () => busy(find, async () => {
      if (input.value.trim().length < 2) throw new Error("Type the place or address.");
      const options = await searchPlace(input.value.trim(), state.trip.city);
      if (!options.length) throw new Error("Not found. Try the street address.");
      found.replaceChildren(...options.slice(0, 4).map((place) => button(`${place.name}: ${shortAddress(place)}`, () => {
        item.place_id = place.place_id;
        item.where = place.address.slice(0, 160);
        draw();
      }, "ghost result")));
    }));
    return el("div", { className: "edit-add" }, input, find, found);
  };

  const row = (item) => {
    const head = button(`${item.time ? shortClock(item.time) : "Any time"} · ${item.title || "New"}`, () => { open = open === item ? null : item; draw(); }, "ghost result");
    if (open !== item) return el("div", { className: "edit-row" }, head);
    const day = el("select", { ariaLabel: "Day" }, ...Array.from({ length: draft.count }, (_, i) => el("option", { value: i, textContent: `Day ${i + 1}`, selected: i === item.day })));
    day.onchange = () => { item.day = Number(day.value); draw(); };
    return el("div", { className: "edit-row" }, head,
      field("What", "text", item.title, (v) => { item.title = v.trim(); draw(); }, { maxLength: 160 }),
      field("Starts", "time", item.time, (v) => { retime(item, v); draw(); }),
      field("Ends", "time", item.end, (v) => { item.end = v || null; }),
      el("label", {}, "Day", day),
      el("label", {}, "Where", el("small", { textContent: item.where || "No place yet" })), pinFinder(item),
      field("Notes", "textarea", item.details, (v) => { item.details = v; }, { rows: 5, maxLength: 2000 }),
      field("How to get to the next one", "text", item.then, (v) => { item.then = v; }, { maxLength: 300 }),
      button("Delete this", () => { if (confirm(`Delete "${item.title}"?`)) { draft.agenda.splice(draft.agenda.indexOf(item), 1); draw(); } }));
  };

  function draw() {
    const scroll = sheet.querySelector(".sheet-body").scrollTop;
    const together = el("input", { type: "checkbox", checked: shift });
    together.onchange = () => { shift = together.checked; };
    const days = Array.from({ length: draft.count }, (_, d) => [
      el("h3", { textContent: `Day ${d + 1}: ${dayName(dateOf(d))}` }),
      ...sorted(d).map(row),
      button("+ Add something", () => {
        open = { day: d, time: null, end: null, title: "", where: "", place_id: null, details: "", then: "" };
        draft.agenda.push(open);
        draw();
      }),
    ]).flat();
    const more = button("+ Add a day", () => { draft.count += 1; draw(); });
    more.disabled = draft.count >= 7;
    const file = el("input", { type: "file", accept: "application/pdf,.pdf", hidden: true });
    file.onchange = () => {
      const [chosen] = file.files;
      if (!chosen) return;
      const id = state.tripId;
      $("city").value = state.trip.city;
      sheet.remove();
      readItinerary(chosen, id).catch((error) => status(error.message));
    };
    const save = button("Save changes", () => busy(save, async () => {
      const { count, ...rest } = draft;
      const trip = {
        ...state.trip, ...rest, days: Array.from({ length: count }, () => []), times: {}, events: [],
        agenda: draft.agenda.filter((item) => item.title).map(({ warning, ...item }) => item),
      };
      if (!trip.agenda.length) throw new Error("Keep at least one thing in the trip.");
      const out = await api("POST", "/api/schedule", trip);
      localStorage.removeItem(EDITING);
      sheet.remove();
      season = { key: "", days: [] };
      setTrip(out, { tripId: state.tripId, dirty: true });
      show("plan");
      if (saving) await saveTrip();
      const clashes = out.trip.agenda.filter((item) => item.warning).length;
      notify(clashes ? "⚠️" : "✅", "Your plan is updated", clashes ? `${clashes} timing clash${clashes > 1 ? "es" : ""} to look at.` : "Everything fits.");
    }), "edit-save");
    box.replaceChildren(
      button("📄 My itinerary changed: upload the new PDF", () => file.click()), file,
      field("First day", "date", draft.start_date, (v) => { if (v) { draft.start_date = v; draw(); } }),
      el("label", { className: "tick" }, together, " When I move a start time, move the rest of that day too"),
      ...days, more, save);
    sheet.querySelector(".sheet-body").scrollTop = scroll;
    keep();
  }
  draw();
}

resumeDraft();
