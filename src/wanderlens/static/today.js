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
  if (!$("view-me").hidden) renderMe();
}

function setSpot(key, label) {
  const results = openSheet(`Where is ${label.toLowerCase()}?`);
  const input = el("input", { placeholder: "Address or name of the place", ariaLabel: label });
  const find = el("button", { textContent: "Find it" });
  const choices = el("div");
  find.onclick = () => busy(find, async () => {
    const query = input.value.trim();
    if (query.length < 2) throw new Error("Type the address or name.");
    const found = await findNear(query);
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

const plainWords = (text = "") => text.split(/[;,]/).map((w) => w.trim().replace(/_/g, " ")).filter(Boolean).slice(0, 3).join(", ");
const KINDS = { fast_food: "Fast food", place_of_worship: "Place of worship" };

// What the map's volunteers have noted about a place. Nothing here is a rating.
function factsAbout(tags) {
  const kind = tags.amenity ?? tags.tourism ?? tags.leisure ?? tags.historic ?? "";
  const is = [plainWords(tags.cuisine), KINDS[kind] ?? plainWords(kind)].filter(Boolean).join(" · ");
  const yes = (value) => value === "yes" || value === "only";
  return { is: is.charAt(0).toUpperCase() + is.slice(1), extras: [
    yes(tags["diet:vegan"]) && "🌱 Vegan options", !yes(tags["diet:vegan"]) && yes(tags["diet:vegetarian"]) && "🥗 Vegetarian options",
    yes(tags["diet:halal"]) && "Halal", yes(tags.outdoor_seating) && "🪑 Outdoor seats", yes(tags.takeaway) && "🥡 Takeaway",
    yes(tags.wheelchair) && "♿ Step-free", tags.fee === "no" && "Free entry", tags.brand && "🔗 Chain"].filter(Boolean) };
}

function pickCard(spot, kind, at) {
  const facts = factsAbout(spot.tags);
  const photo = cover(spot, spot.name);
  photo.querySelector(".cover-icon").textContent = kind === "eat" ? foodIcon(spot.tags) : SIGHT_ICONS[spot.tags.amenity] ?? SIGHT_ICONS[spot.tags.tourism] ?? "🏛️";
  const site = spot.tags.website ?? spot.tags["contact:website"];
  const address = [spot.tags["addr:street"], spot.tags["addr:city"]].filter(Boolean).join(" ");
  const state_ = el("b", { className: "open-now" });
  const about = el("p", { className: "about" });
  const links = el("small", { className: "links" });
  const body = el("div", { className: "pick-body" }, el("strong", { textContent: spot.name }),
    el("small", { textContent: [facts.is, `${far(metres(at, spot.lat, spot.lon))} away`].filter(Boolean).join(" · ") }), state_, about,
    el("div", { className: "chips" }, ...facts.extras.map((text) => el("span", { textContent: text }))),
    links,
    walkButton(spot));
  links.append(...(/^https?:\/\//.test(site ?? "") ? [link(site, kind === "eat" ? "Menu and website" : "Website")] : []),
      link(`https://www.google.com/search?${new URLSearchParams({ q: `${spot.name} ${address} reviews` })}`, "Read reviews"), link(spot.source, "source"));
  // a couple of sentences about a sight, from Wikipedia
  if (kind === "see") {
    story(spot).then((found) => {
      if (!found) return;
      about.textContent = found.text.split(/(?<=\.)\s/).slice(0, 2).join(" ");
      links.prepend(link(found.source, "Wikipedia")); // the credit, outside the trimmed text
    }).catch(() => {});
  }
  return { node: el("article", { className: "pick" }, photo, body), state_ };
}

// Three places within a short walk, side by side, with what is known about each.
async function surprise(kind) {
  clip("pick");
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
  if (spots.filter((spot) => !shown.has(spot.place_id)).length < 3) spots.forEach((spot) => shown.delete(spot.place_id));

  // places we can say something about come first, with some luck mixed in
  const score = (spot) => Object.keys(factsAbout(spot.tags).extras).length + (spot.tags.cuisine ? 2 : 0) + (spot.hours ? 2 : 0) +
    (spot.tags.website ? 1 : 0) + (spot.wikidata && kind === "see" ? 3 : 0) + Math.random() * 4;
  const chosen = spots.filter((spot) => !shown.has(spot.place_id)).map((spot) => [score(spot), spot])
    .sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, spot]) => spot);
  chosen.forEach((spot) => shown.add(spot.place_id));

  const cards = chosen.map((spot) => pickCard(spot, kind, at));
  const again = el("button", { className: "ghost", textContent: "🎲 Three more" });
  again.onclick = () => surprise(kind);
  box.replaceChildren(el("p", { className: "hint", textContent: "Details from OpenStreetMap. Star ratings are not free to show, so tap Read reviews." }),
    ...cards.map((card) => card.node), again);
  sound("whoosh");
  const states = await api("POST", "/api/open", { hours: chosen.map((spot) => (spot.hours ?? "").slice(0, 250)), at: localNow() }).catch(() => []);
  cards.forEach((card, i) => {
    card.state_.textContent = states[i]?.text || "Opening hours not listed";
    card.state_.dataset.open = states[i]?.open ?? "";
  });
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

async function todayWeather(city, at = CENTRES[city]) {
  const date = new Date().toLocaleDateString("en-CA");
  if (weatherFor === `${city}|${date}` || !at) return;
  const asked = `${city}|${date}`;
  weatherFor = asked;
  $("today-weather").hidden = true;
  try {
    const [day] = await api("POST", "/api/season", { at, start_date: date, days: 1 });
    if (day.high == null || weatherFor !== asked) return; // you have moved since asking
    const holiday = day.events[0] ? ` · 🎉 ${day.events[0].name}` : "";
    $("today-weather").textContent = `${SKY(day)} ${Math.round(day.high * 9 / 5 + 32)}°F / ${Math.round(day.high)}°C ${city === "near you" ? city : `in ${city}`}${holiday}`;
    $("today-weather").hidden = false;
    // it rains or snows on the picture only when the forecast says it will outside
    $("today-hero").dataset.sky = !day.wet ? "" : day.high <= 2 ? "snow" : "rain";
    if (day.wet && !$("pop") && firstToday("wet")) {
      notify(day.high <= 2 ? "❄️" : "☔", day.high <= 2 ? "Snow likely today" : "Rain likely today", "Take an umbrella. Forecast by Open-Meteo.");
    }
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
  if (days >= 0 && days <= 3 && state.plan && !$("pop") && firstToday("trip")) {
    notify("🧳", days === 0 ? `${city} starts today!` : `${city} in ${days} ${days === 1 ? "day" : "days"}`, "Tap to look over your plan.", () => show("plan"));
  }
  const todayDate = localNow().split("T")[0];
  const due = state.plan?.days.find((day) => day.date === todayDate)?.events ?? [];
  if (due.length && !$("pop") && firstToday("event")) notify("✈️", "Today in your itinerary", due[0].text, () => show("plan"));
  $("today-trip").textContent = days === 0 ? `🧳 Your ${city} trip starts today!` : `🧳 ${city} in ${days} ${days === 1 ? "day" : "days"}`;
}

const AWAY = 60000; // metres from a city the app has photos for
let around = null; // where you are and what is worth seeing there, when that is somewhere else

// Says hello when the phone turns up in one of the app's cities after being somewhere else.
function arrivedIn(city) {
  let before;
  try {
    before = localStorage.getItem("wanderlens-here");
    localStorage.setItem("wanderlens-here", city);
  } catch { return; }
  if (city && before !== null && before !== city) {
    notify("🛬", `Welcome to ${city}!`, "Just landed? Tap for the way to your hotel.", () => show("help"));
  }
}

// back in the app after a flight or a drive: look again where you are
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !$("view-today").hidden) renderToday();
});

// If you are not in one of the app's cities, Today is about your surroundings.
async function lookAround() {
  const at = await here().catch(() => null);
  if (!at) return todayWeather($("city").value || "New York");
  const city = Object.keys(CENTRES).find((name) => metres(at, ...CENTRES[name]) < AWAY);
  arrivedIn(city ?? "");
  if (city) {
    if (around) {
      around = null; // you have left wherever that was
      todaysSpot();
    }
    return todayWeather(city);
  }
  todayWeather("near you", at);
  if (around && metres(at, ...around.at) < 2000) return showNearby();
  around = { at, spots: [] };
  try {
    around.spots = (await overpass(SIGHTS, at, 12000)).map((item) => ({ name: item.tags?.["name:en"] ?? item.tags?.name,
      lat: item.lat ?? item.center?.lat, lon: item.lon ?? item.center?.lon, wikidata: item.tags?.wikidata,
      place_id: `${item.type[0].toUpperCase()}${item.id}`, category: item.tags?.tourism ?? item.tags?.leisure ?? "place" }))
      .filter((spot) => spot.name && spot.wikidata);
  } catch { /* the free map search is busy */ }
  showNearby();
}

async function showNearby() {
  const here_ = around;
  const hero = $("today-hero");
  const spot = here_.spots[(new Date().getDate() + spotShift) % (here_.spots.length || 1)];
  hero.querySelector(".credit")?.remove();
  hero.style.removeProperty("--photo");
  $("today-spot").textContent = spot ? spot.name : "Ask below for somewhere close";
  hero.querySelector("small").textContent = "Near you today";
  $("today-go").hidden = !spot;
  if (!spot) return;
  $("today-go").onclick = () => getThere(spot);
  const photo = await fetchPhoto(spot.wikidata).catch(() => null);
  if (!photo || around !== here_ || $("today-spot").textContent !== spot.name) return;
  hero.style.setProperty("--photo", `url("${photo.url}")`);
  hero.querySelector(".credit")?.remove();
  hero.append(photoCredit(photo));
}

// a different sight each day, the same one all day
function todaysSpot() {
  if (around) return showNearby();
  const places = cityIdeas();
  const hero = $("today-hero");
  if (!places.length) return;
  hero.querySelector("small").textContent = "Today's spot";
  $("today-go").hidden = false;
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
  lookAround();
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
