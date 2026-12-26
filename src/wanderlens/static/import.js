"use strict";
// Steps 1 to 3: trip details, reading places, checking matches.

const OCR_SRC = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
const MAX_PLACES = 25;

function addMentions(names) {
  const seen = new Set(state.mentions.map((m) => m.toLowerCase()));
  for (const name of names.map((n) => n.trim()).filter((n) => n.length >= 2)) {
    if (!seen.has(name.toLowerCase()) && state.mentions.length < MAX_PLACES) {
      state.mentions.push(name);
      seen.add(name.toLowerCase());
    }
  }
  renderMentions();
  persist();
}

function renderMentions() {
  renderFeed();
  $("mentions").replaceChildren(...state.mentions.map((name, i) => {
    const input = el("input", { value: name, ariaLabel: "Place name" });
    input.onchange = () => { state.mentions[i] = input.value.trim(); persist(); };
    const remove = el("button", { className: "remove", textContent: "×", ariaLabel: `Remove ${name}` });
    remove.onclick = () => { state.mentions.splice(i, 1); renderMentions(); persist(); };
    return el("li", {}, input, remove);
  }));
  const count = state.mentions.length;
  $("found").hidden = !count;
  $("example").hidden = !!count || $("city").value !== "New York";
  $("found-title").textContent = `${plural(count, "place")} found`;
  $("find").hidden = !count || state.step !== 1;
  $("find").textContent = `Find ${plural(count, "place")} →`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function readText(text) {
  const result = await api("POST", "/api/mentions", { text: text.slice(0, 10000) });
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
  fx.work("scan", "Waking up the reader", "The first time takes longer.", files[0]);
  if (!window.Tesseract) await loadScript(OCR_SRC);
  const worker = await window.Tesseract.createWorker("eng");
  let text = "";
  try {
    for (let i = 0; i < files.length; i++) {
      fx.work("scan", "Reading your screenshot", `${i + 1} of ${files.length} · stays on your phone`, files[i]);
      const found = (await worker.recognize(files[i])).data.text;
      text += found + "\n";
      found.split("\n").map((line) => line.replace(/^[^\p{L}\p{N}]+/u, "").trim()).filter((line) => line.length > 3).slice(0, 4).forEach(fx.pop);
    }
  } finally {
    await worker.terminate();
    fx.done();
  }
  await readText(text);
}

async function findPlaces() {
  const names = state.mentions.filter(Boolean);
  const city = $("city").value;
  // keep earlier choices; only search names that are new
  const known = new Map(state.matches.filter((m) => m.city === city).map((m) => [m.query, m]));
  const matches = [];
  try {
  for (let i = 0; i < names.length; i++) {
    if (!known.has(names[i])) {
      fx.work("radar", `Finding ${names[i]}`, `${i + 1} of ${names.length} on OpenStreetMap`);
      const options = await api("POST", "/api/places/search", { query: names[i], city });
      const chosen = options.length && options[0].confidence >= 0.6 ? options[0].place_id : "";
      known.set(names[i], { query: names[i], city, options, chosen });
      if (chosen) fx.pop(options[0].name);
    }
    matches.push(known.get(names[i]));
  }
  } finally {
    fx.done();
  }
  state.matches = matches;
  renderMatches();
  setStep(2);
}

const shortAddress = (place) => place.address.split(",").slice(1, 4).join(",").trim();

function renderMatches() {
  $("matches").replaceChildren(...state.matches.map((match) => {
    const box = el("div", { className: "match" });
    if (!match.options.length) {
      box.classList.add("unsure");
      box.append(cover(null, match.query), el("strong", { textContent: match.query }),
        el("small", { textContent: "Not found. Go back and check the spelling." }));
      return box;
    }
    const select = el("select", { ariaLabel: `Match for ${match.query}`, hidden: !!match.chosen },
      el("option", { value: "", textContent: "Leave this one out" }),
      ...match.options.map((p) => el("option", { value: p.place_id, textContent: `${p.name}: ${shortAddress(p)}` })));
    select.value = match.chosen;
    const head = el("div");
    const update = () => {
      match.chosen = select.value;
      box.classList.toggle("unsure", !match.chosen);
      const place = match.options.find((p) => p.place_id === match.chosen);
      const change = el("button", { className: "text-button", textContent: "Change" });
      change.onclick = () => { select.hidden = !select.hidden; };
      head.replaceChildren(cover(place, place?.name ?? match.query), el("strong", { textContent: place?.name ?? match.query }),
        el("small", {}, ...(place ? [`${shortAddress(place)} · `, link(place.source_url, "source")]
          : ["Which one did you mean?"])), change);
    };
    select.onchange = () => { update(); persist(); };
    update();
    box.append(head, select);
    return box;
  }));
}

const STEPS = [
  ["Turn saved posts into a trip", "Add the places you want to see."],
  ["Did we get these right?", "Tap Change if one looks wrong."],
  ["Shape your days", "Dates and pace, then you're done."],
];
const PACES = { relaxed: ["Relaxed", "10 to 6"], balanced: ["Balanced", "9:30 to 7:30"], packed: ["Packed", "9 to 9"] };
function setStep(step) {
  state.step = step;
  $("step-title").textContent = STEPS[step - 1][0];
  $("step-sub").textContent = STEPS[step - 1][1];
  document.querySelectorAll(".progress li").forEach((li, i) => li.classList.toggle("on", i < step));
  for (const n of [1, 2, 3]) $(`step-${n}`).hidden = n !== step;
  $("back").hidden = step === 1;
  $("find").hidden = step !== 1 || !state.mentions.length;
  $("next").hidden = step !== 2;
  $("make").hidden = step !== 3;
  window.scrollTo(0, 0);
  persist();
}

function renderChoices() {
  $("days-label").textContent = plural(Number($("days").value), "day");
  $("less").disabled = Number($("days").value) <= 1;
  $("more").disabled = Number($("days").value) >= 7;
  $("pace-tiles").replaceChildren(...Object.entries(PACES).map(([value, [name, hours]]) => {
    const button = el("button", { className: $("pace").value === value ? "on" : "" },
      name, el("small", { textContent: hours }));
    button.onclick = () => { $("pace").value = value; renderChoices(); persist(); };
    return button;
  }));
}

// Names of whole areas. A hotel has to be a building or a street address.
const AREAS = new Set(["administrative", "borough", "city", "city_district", "county", "island", "municipality",
  "neighbourhood", "postcode", "quarter", "state", "suburb", "town", "village"]);

// The person picks from what OpenStreetMap found; the first result is never assumed.
async function chooseHotel(text, box, done) {
  const query = text.trim();
  if (query.length < 2) throw new Error("Type your hotel's name or street address.");
  const found = await api("POST", "/api/places/search", { query, city: $("city").value });
  const options = found.filter((place) => !AREAS.has(place.category));
  if (!options.length) {
    throw new Error(found.length ? "That is a whole area. Type the hotel's name or street address."
      : "Hotel not found. Try its street address.");
  }
  box.replaceChildren(el("p", { className: "hint", textContent: "Which one is yours?" }), ...options.map((place) => {
    const pick = el("button", { className: "ghost result" }, el("strong", { textContent: place.name }),
      el("small", { textContent: place.address }));
    pick.onclick = () => { state.hotel = place; done(); };
    return pick;
  }));
}

function renderHotel() {
  const hotel = state.hotel;
  if (!hotel) return $("hotel-result").replaceChildren();
  const clear = el("button", { className: "text-button", textContent: "Remove hotel" });
  clear.onclick = () => { state.hotel = null; $("hotel").value = ""; renderHotel(); persist(); };
  $("hotel-result").replaceChildren(
    el("p", { className: "hint" }, `${hotel.address} · `, link(hotel.source_url, "source")), clear);
}

$("read").onclick = (e) => busy(e.target, () => readText($("text").value));
$("photos").onchange = async (e) => {
  const files = [...e.target.files];
  if (files.length) await busy(e.target, () => readPhotos(files));
  $("found").scrollIntoView({ behavior: "smooth" });
  e.target.value = "";
};
$("add").onclick = () => { addMentions([$("manual").value]); $("manual").value = ""; };
$("manual").onkeydown = (e) => { if (e.key === "Enter") $("add").click(); };
$("find").onclick = (e) => busy(e.target, findPlaces);
$("hotel-find").onclick = (e) => busy(e.target, async () => {
  await chooseHotel($("hotel").value, $("hotel-result"), () => { renderHotel(); persist(); status("Hotel set."); });
});
for (const id of TRIP_FIELDS) $(id).onchange = persist;
$("city").onchange = () => { renderChoices(); renderMentions(); persist(); applyTheme(); };
$("back").onclick = () => setStep(state.step - 1);
$("next").onclick = () => {
  if (!state.matches.some((m) => m.chosen)) return status("Pick at least one place first.");
  setStep(3);
};
const stepDays = (change) => () => {
  $("days").value = Math.min(7, Math.max(1, Number($("days").value) + change));
  renderChoices();
  persist();
};
$("less").onclick = stepDays(-1);
$("more").onclick = stepDays(1);
$("example").onclick = () => addMentions(
  ["Central Park", "Levain Bakery", "Museum of Modern Art", "Katz's Delicatessen", "Brooklyn Bridge", "Grand Central Terminal"]);
$("reset").onclick = () => {
  Object.assign(state, { mentions: [], matches: [], hotel: null });
  $("hotel").value = $("text").value = "";
  renderHotel();
  renderMentions();
  renderMatches();
  persist();
};
