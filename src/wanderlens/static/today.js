"use strict";
// Today: the places you go all the time, one tap away, and a nudge when you cannot decide.

const MY_SPOTS = "wanderlens-spots"; // saved on this phone only
const REGULARS = [["home", "Home"], ["work", "Work"], ["gym", "Gym"]];
const STROLL = 800; // metres, about ten minutes on foot
const PICKS = {
  eat: { title: "I'm hungry", filter: '["amenity"~"^(restaurant|cafe|fast_food)$"]["name"]' },
  see: { title: "Somewhere new", filter: SIGHTS },
};
const shown = new Set(); // so "Another one" does not repeat itself

function mySpots() {
  try { return JSON.parse(localStorage.getItem(MY_SPOTS)) || {}; } catch { return {}; }
}

function keepSpot(key, place) {
  const all = mySpots();
  if (place) all[key] = place;
  else delete all[key];
  try { localStorage.setItem(MY_SPOTS, JSON.stringify(all)); } catch { status("This phone would not save that."); }
  renderToday();
}

function setSpot(key, label) {
  const results = openSheet(`Where is ${label.toLowerCase()}?`);
  const input = el("input", { placeholder: "Address or name of the place", ariaLabel: label });
  const find = el("button", { textContent: "Find it" });
  const choices = el("div");
  find.onclick = () => busy(find, async () => {
    const query = input.value.trim();
    if (query.length < 2) throw new Error("Type the address or name.");
    const found = await api("POST", "/api/places/search", { query, city: $("city").value });
    if (!found.length) throw new Error("Not found. Try the street address.");
    choices.replaceChildren(...found.map((place) => {
      const pick = el("button", { className: "ghost result" }, el("strong", { textContent: place.name }), el("small", { textContent: place.address }));
      pick.onclick = () => {
        $("sheet")?.remove();
        keepSpot(key, place);
        notify("✅", `${label} saved`, "One tap on Today now shows the way.");
      };
      return pick;
    }));
  });
  results.replaceChildren(input, find, choices, el("p", { className: "hint", textContent: "Saved on this phone, not in an account." }));
}

// One place at random from what is mapped within a short walk. A pick, not a rating.
async function surprise(kind) {
  const box = $("today-pick");
  const note = (text) => box.replaceChildren(el("p", { className: "hint", textContent: text }));
  note("Looking around you…");
  let at, found;
  try {
    at = await here();
    found = await overpass(PICKS[kind].filter, at, STROLL);
  } catch (error) {
    return note(/location|browser/i.test(error.message) ? error.message : "The free map search is not answering. Try again in a moment.");
  }
  const spots = found.map((item) => {
    const tags = item.tags ?? {};
    return { tags, name: tags["name:en"] ?? tags.name, lat: item.lat ?? item.center?.lat, lon: item.lon ?? item.center?.lon,
      place_id: `${item.type[0].toUpperCase()}${item.id}`, wikidata: tags.wikidata, hours: tags.opening_hours,
      source: `https://www.openstreetmap.org/${item.type}/${item.id}` };
  }).filter((spot) => spot.name);
  if (!spots.length) return note("Nothing mapped within a ten minute walk.");
  if (spots.every((spot) => shown.has(spot.place_id))) spots.forEach((spot) => shown.delete(spot.place_id));
  const fresh = spots.filter((spot) => !shown.has(spot.place_id));
  const spot = fresh[Math.floor(Math.random() * fresh.length)];
  shown.add(spot.place_id);

  const photo = cover(spot, spot.name);
  photo.querySelector(".cover-icon").textContent = kind === "eat" ? foodIcon(spot.tags) : "🏛️";
  const again = el("button", { className: "ghost", textContent: "🎲 Another one" });
  again.onclick = () => surprise(kind);
  box.replaceChildren(el("article", { className: "pick" }, photo,
    el("div", { className: "pick-body" }, el("strong", { textContent: spot.name }),
      el("small", {}, `${far(metres(at, spot.lat, spot.lon))} away${spot.hours ? ` · ${spot.hours}` : ""} · `, link(spot.source, "source")),
      walkButton(spot), again)));
  sound("whoosh");
}

// one friendly nudge at each mealtime, not more
function mealNudge(hour) {
  const meal = hour >= 12 && hour < 14 ? "Lunch" : hour >= 18 && hour < 21 ? "Dinner" : null;
  const key = `${new Date().toDateString()}|${meal}`;
  try {
    if (!meal || localStorage.getItem("wanderlens-nudge") === key) return;
    localStorage.setItem("wanderlens-nudge", key);
  } catch { return; }
  notify("🍜", `${meal} time?`, "Tap and I'll pick somewhere close.", () => surprise("eat"));
}

function renderToday() {
  const now = new Date();
  const hour = now.getHours();
  $("today-hello").textContent = hour < 5 ? "Up late?" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  $("today-date").textContent = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  mealNudge(hour);
  const saved = mySpots();
  $("regulars").replaceChildren(...REGULARS.map(([key, label]) => {
    const place = saved[key];
    const go = el("button", { className: place ? "regular set" : "regular" }, el("i", {}, icon(key)),
      el("strong", { textContent: label }), el("small", { textContent: place ? place.name : "Tap to set" }));
    go.onclick = () => (place ? getThere(place) : setSpot(key, label));
    const change = el("button", { className: "text-button", textContent: "Change", hidden: !place });
    change.onclick = () => setSpot(key, label);
    return el("div", {}, go, change);
  }));
}

for (const [kind, { title }] of Object.entries(PICKS)) {
  const tile = el("button", { className: `decide ${kind}` }, el("span", { textContent: kind === "eat" ? "🍜" : "🧭" }), el("strong", { textContent: title }),
    el("small", { textContent: "within a 10 minute walk" }));
  tile.onclick = () => busy(tile, () => surprise(kind));
  $("decide").append(tile);
}
