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
  $("mentions").replaceChildren(...state.mentions.map((name, i) => {
    const input = el("input", { value: name, ariaLabel: "Place name" });
    input.onchange = () => { state.mentions[i] = input.value.trim(); persist(); };
    const remove = el("button", { className: "secondary remove", textContent: "×", ariaLabel: `Remove ${name}` });
    remove.onclick = () => { state.mentions.splice(i, 1); renderMentions(); persist(); };
    return el("li", {}, input, remove);
  }));
  $("find").disabled = state.mentions.length === 0;
}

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
  status("Loading the text reader (first time takes longer)…", true);
  if (!window.Tesseract) await loadScript(OCR_SRC);
  const worker = await window.Tesseract.createWorker("eng");
  let text = "";
  try {
    for (let i = 0; i < files.length; i++) {
      status(`Reading screenshot ${i + 1} of ${files.length}…`, true);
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
    status(`Searching ${i + 1} of ${names.length}: ${names[i]}`, true);
    const options = await api("POST", "/api/places/search", { query: names[i], city: $("city").value });
    const chosen = options.length && options[0].confidence >= 0.6 ? options[0].place_id : "";
    state.matches.push({ query: names[i], options, chosen });
    renderMatches();
  }
  status("Check each match, then make your plan.");
  persist();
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
    select.onchange = () => { update(); persist(); };
    update();
    box.append(select, source);
    return box;
  }));
}

function renderHotel() {
  const hotel = state.hotel;
  if (!hotel) return $("hotel-result").replaceChildren();
  const clear = el("button", { className: "secondary", textContent: "Remove hotel" });
  clear.onclick = () => { state.hotel = null; $("hotel").value = ""; renderHotel(); persist(); };
  $("hotel-result").replaceChildren(
    el("p", { className: "hint" }, `${hotel.address} · `, link(hotel.source_url, "source")), clear);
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
$("hotel-find").onclick = (e) => busy(e.target, async () => {
  const query = $("hotel").value.trim();
  if (query.length < 2) throw new Error("Type a hotel name or address first.");
  const options = await api("POST", "/api/places/search", { query, city: $("city").value });
  if (!options.length) throw new Error("Hotel not found. Try its street address.");
  state.hotel = options[0];
  renderHotel();
  persist();
  status("Hotel set. Check the address shown.");
});
for (const id of TRIP_FIELDS) $(id).onchange = persist;
