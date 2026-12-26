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

// where to ask about the weather before anyone shares a location
const CENTRES = { "New York": [40.75, -73.98], Mumbai: [19.07, 72.87], Delhi: [28.61, 77.21] };
const SKY = (day) => (day.wet ? "🌧️" : day.high >= 30 ? "🥵" : day.high <= 5 ? "🥶" : "🌤️");
let weatherFor = "";

async function todayWeather(city) {
  const date = new Date().toLocaleDateString("en-CA");
  if (weatherFor === `${city}|${date}` || !CENTRES[city]) return;
  weatherFor = `${city}|${date}`;
  $("today-weather").hidden = true;
  try {
    const [day] = await api("POST", "/api/season", { at: CENTRES[city], start_date: date, days: 1 });
    if (day.high == null) return;
    const holiday = day.events[0] ? ` · 🎉 ${day.events[0].name}` : "";
    $("today-weather").textContent = `${SKY(day)} ${Math.round(day.high * 9 / 5 + 32)}°F / ${Math.round(day.high)}°C in ${city}${holiday}`;
    $("today-weather").hidden = false;
    // it rains or snows on the picture only when the forecast says it will outside
    $("today-hero").dataset.sky = !day.wet ? "" : day.high <= 2 ? "snow" : "rain";
  } catch {
    weatherFor = ""; // ask again next time
  }
}

// the photo feed loads at start-up, so it may arrive just after the first look
const cityIdeas = () => ideas.cities[$("city").value] ?? ideas.cities["New York"] ?? [];

const photoCredit = (photo) => {
  const node = link(photo.source, photo.credit);
  node.className = "credit";
  return node;
};

let spotShift = 0; // how far the person has flicked on from today's spot

// days until the trip you planned
function tripCountdown() {
  const start = state.trip?.start_date;
  const days = start ? Math.round((new Date(`${start}T00:00`) - new Date().setHours(0, 0, 0, 0)) / 86400000) : -1;
  $("today-trip").hidden = days < 0 || days > 60;
  const city = state.trip?.city || "your city";
  $("today-trip").textContent = days === 0 ? `🧳 Your ${city} trip starts today!` : `🧳 ${city} in ${days} ${days === 1 ? "day" : "days"}`;
}

// a different sight each day, the same one all day
function todaysSpot() {
  const places = cityIdeas();
  const hero = $("today-hero");
  if (!places.length) return;
  const now = new Date();
  const place = places[(Math.floor((now - new Date(now.getFullYear(), 0, 1)) / 86400000) + spotShift) % places.length];
  hero.style.setProperty("--photo", `url("${place.photo.url}")`);
  hero.querySelector(".credit")?.remove();
  hero.append(photoCredit(place.photo));
  $("today-spot").textContent = place.name;
  $("today-go").onclick = () => busy($("today-go"), async () => {
    const [found] = await api("POST", "/api/places/search", { query: place.name, city: $("city").value || "New York" });
    if (!found) throw new Error("Could not find it on the map just now.");
    getThere(found);
  });
}

// the two picture tiles borrow photos the app already credits
function dressTiles() {
  const places = cityIdeas();
  const borrow = { eat: places.find((p) => /Market|Deli/.test(p.name)), see: places.find((p) => /High Line|Marine|Lotus/.test(p.name)) };
  for (const [kind, place] of Object.entries(borrow)) {
    const tile = document.querySelector(`.decide.${kind}`);
    if (!place || !tile) continue;
    tile.style.setProperty("--photo", `url("${place.photo.url}")`);
    tile.parentElement.querySelector(".credit")?.remove();
    tile.parentElement.append(photoCredit(place.photo));
  }
}

function renderToday() {
  const now = new Date();
  const hour = now.getHours();
  $("today-hello").textContent = hour < 5 ? "Up late?" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  $("today-date").textContent = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  $("today-hero").dataset.time = hour < 6 || hour >= 20 ? "night" : hour >= 17 ? "dusk" : "day";
  todaysSpot();
  dressTiles();
  todayWeather($("city").value || "New York");
  tripCountdown();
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

$("magic").onclick = () => openLens();
$("movie").onclick = () => chooseMovie();
$("safety").onclick = () => openSafety();
$("help-safety").onclick = () => openSafety();
$("today-next").onclick = () => { spotShift++; sound("whoosh"); todaysSpot(); };

for (const [kind, { title }] of Object.entries(PICKS)) {
  const tile = el("button", { className: `decide ${kind}` }, el("span", { textContent: kind === "eat" ? "🍜" : "🧭" }), el("strong", { textContent: title }),
    el("small", { textContent: "10 minutes' walk" }));
  tile.onclick = () => busy(tile, () => surprise(kind));
  $("decide").append(el("div", {}, tile));
}
