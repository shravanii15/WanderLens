"use strict";
// Upload an itinerary PDF: its days stay in its order, each place is checked on the map.
// The PDF is opened on the phone by Mozilla's pdf.js. Only the text is sent, to find the names.

const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";

async function pdfText(file) {
  const pdfjs = await import(`${PDFJS}pdf.min.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.mjs`;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  let text = "";
  for (let n = 1; n <= Math.min(doc.numPages, 15); n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    // words that sit at the same height belong to the same line
    let line = "", height = null;
    for (const item of items) {
      if (height !== null && Math.abs(item.transform[5] - height) > 3) { text += `${line}\n`; line = ""; }
      line += item.str;
      height = item.transform[5];
    }
    text += `${line}\n`;
  }
  return text;
}

async function readItinerary(file) {
  fx.work("scan", "Reading your itinerary", "Opened on your phone");
  let found;
  try {
    const text = await pdfText(file).catch(() => { throw new Error("Could not open that PDF."); });
    if (!text.trim()) throw new Error("That PDF is a picture, with no text in it. Add screenshots of it instead.");
    found = await api("POST", "/api/itinerary", { text: text.slice(0, 40000) });
    if (!found.days.length) throw new Error("No place names found in that PDF.");
    const city = $("city").value;
    let number = 0;
    const total = found.days.reduce((sum, day) => sum + day.places.length, 0);
    for (const day of found.days) {
      const matches = [];
      for (const [n, query] of day.places.entries()) {
        fx.work("radar", `Finding ${query}`, `${++number} of ${total} on OpenStreetMap`);
        const options = await api("POST", "/api/places/search", { query, city });
        const chosen = options.length && options[0].confidence >= 0.6 ? options[0].place_id : "";
        matches.push({ query, options, chosen, time: day.times[n] });
      }
      day.matches = matches;
    }
  } finally {
    fx.done();
  }
  checkItinerary(found);
}

// Nothing is taken on trust: every match can be changed or left out before the plan is made.
function checkItinerary(found) {
  const box = openSheet("Your itinerary, day by day");
  const start = el("input", { type: "date", ariaLabel: "First day", value: found.days[0].date ?? $("start").value });
  const rows = found.days.flatMap((day, d) => [el("h3", { textContent: day.title || (day.date ? dayName(day.date) : `Day ${d + 1}`) }),
    ...day.events.map((event) => el("p", { className: "event", textContent: `✈️ ${event.text}` })),
    ...day.matches.map((match) => {
      const written = `In your PDF: ${match.time ? `${match.time} ` : ""}${match.query}`;
      if (!match.options.length) return el("p", { className: "hint", textContent: `✕ ${written}: not found on the map` });
      const pick = el("select", { ariaLabel: `Match for ${match.query}` },
        el("option", { value: "", textContent: "Leave this one out" }),
        ...match.options.map((p) => el("option", { value: p.place_id, textContent: `${p.name}: ${shortAddress(p)}` })));
      pick.value = match.chosen;
      pick.onchange = () => { match.chosen = pick.value; };
      return el("label", { className: "read-line" }, el("small", { textContent: written }), pick);
    }),
    el("details", { className: "as-written" }, el("summary", { textContent: "Everything written for this day" }),
      ...day.written.map((line) => el("p", { textContent: line })))]);
  const make = el("button", { textContent: "Lay it out for me" });
  make.onclick = () => busy(make, async () => {
    if (!start.value) throw new Error("Choose your first day.");
    // dated days go on their dates, leaving free days between; the rest follow on
    let next = 0;
    const placed = found.days.map((day) => {
      const after = day.date ? Math.round((new Date(`${day.date}T12:00`) - new Date(`${start.value}T12:00`)) / 86400000) : -1;
      const at = after >= next ? after : next;
      next = at + 1;
      return { at, day };
    });
    if (next > 7) throw new Error("A trip can be at most 7 days. Check the first day.");
    const days = Array.from({ length: next }, () => []);
    const times = {}, events = [], used = new Set();
    for (const { at, day } of placed) {
      events.push(...day.events.map((event) => ({ ...event, day: at })));
      for (const match of day.matches) {
        if (!match.chosen || used.has(match.chosen)) continue;
        used.add(match.chosen);
        days[at].push(match.chosen);
        if (match.time) times[match.chosen] = match.time;
      }
    }
    if (!used.size && !events.length) throw new Error("Pick at least one place.");
    if (used.size > MAX_PLACES) throw new Error(`Keep it to ${MAX_PLACES} places. Leave ${used.size - MAX_PLACES} out.`);
    const trip = { city: $("city").value, start_date: start.value, pace: $("pace").value, hotel_id: state.hotel?.place_id ?? null, days, times, events };
    const out = await api("POST", "/api/schedule", trip);
    $("sheet")?.remove();
    setTrip(out, { dirty: true });
    show("plan");
    if (saving) await saveTrip().catch((error) => status(`Not saved yet: ${error.message}`));
    await loadSeason(state.plan.days);
    showItinerary();
  });
  box.replaceChildren(el("p", { className: "hint", textContent: `City: ${$("city").value}. Check each place, then your first day.` }),
    start, ...rows, make);
}

$("itinerary-file").onchange = (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (file) readItinerary(file).catch((error) => status(error.message));
};
