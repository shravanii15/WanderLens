"use strict";
// Help me now: emergency number, the nearest essentials, the way back, and a city card.

const COUNTRY = { "new york": "US", chicago: "US", "san francisco": "US", london: "UK", mumbai: "India", delhi: "India" };
const GUIDES = { "new york": "/static/guides/new-york.json" };
const NEARBY = [
  ["🚻", "Toilet", '["amenity"="toilets"]'], ["💊", "Pharmacy", '["amenity"="pharmacy"]'], ["🏧", "Cash", '["amenity"="atm"]'],
  ["🚰", "Water", '["amenity"="drinking_water"]'], ["🚇", "Metro", '["railway"="subway_entrance"]'], ["🏥", "Hospital", '["amenity"="hospital"]'],
  ["👮", "Police", '["amenity"="police"]'], ["⛴️", "Ferry", '["amenity"="ferry_terminal"]'],
];

const here = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) return reject(new Error("This browser cannot share your location."));
  navigator.geolocation.getCurrentPosition((p) => resolve([p.coords.latitude, p.coords.longitude]),
    () => reject(new Error("Allow location to see what is near you.")), { enableHighAccuracy: true, timeout: 15000 });
});

function metres([lat1, lon1], lat2, lon2) {
  const rad = Math.PI / 180;
  const x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  return Math.round(Math.hypot(x, (lat2 - lat1) * rad) * 6371000);
}

const directions = (destination, mode) =>
  `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination, travelmode: mode })}`;

function button(href, text) {
  const node = link(href, text);
  node.className = "go";
  return node;
}

// The person's location goes straight to the public Overpass server, never to ours.
async function overpass(filter, at, radius) {
  const query = `[out:json][timeout:15];nwr(around:${radius},${at[0]},${at[1]})${filter}["access"!~"^(private|no)$"];out center 60;`;
  const response = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", body: new URLSearchParams({ data: query }) });
  if (!response.ok) throw new Error("busy");
  return (await response.json()).elements;
}

async function findNearby(label, filter) {
  const box = $("nearby-results");
  const fallback = button(`https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: label })}`, `Search “${label}” in Google Maps`);
  box.replaceChildren(el("p", { className: "hint", textContent: "Looking around you…" }));
  try {
    const at = await here();
    let found = await overpass(filter, at, 800);
    if (!found.length) found = await overpass(filter, at, 4000);
    const spots = found.map((item) => {
      const lat = item.lat ?? item.center?.lat, lon = item.lon ?? item.center?.lon;
      return { item, lat, lon, away: metres(at, lat, lon) };
    }).sort((a, b) => a.away - b.away).slice(0, 4);
    if (!spots.length) throw new Error("none");
    box.replaceChildren(...spots.map(({ item, lat, lon, away }) => {
      const tags = item.tags ?? {};
      const notes = [tags.opening_hours, tags.access === "customers" ? "customers only" : "", tags.fee === "yes" ? "paid" : "",
        tags.wheelchair === "yes" ? "♿ step-free" : ""].filter(Boolean).join(" · ");
      return el("div", { className: "card spot" },
        el("strong", { textContent: tags.name || label }),
        el("small", {}, `${away < 1000 ? `${away} m` : `${(away / 1000).toFixed(1)} km`} away${notes ? ` · ${notes}` : ""} · `,
          link(`https://www.openstreetmap.org/${item.type}/${item.id}`, "source")),
        button(directions(`${lat},${lon}`, "walking"), "🚶 Walk there"));
    }), fallback);
  } catch (error) {
    const message = error.message === "none" ? `No ${label.toLowerCase()} mapped within 4 km.`
      : error.message === "busy" || error instanceof TypeError ? "The free map search is busy. Try Google Maps." : error.message;
    box.replaceChildren(el("p", { className: "hint", textContent: message }), fallback);
  }
}

function renderHotelHelp() {
  const box = $("home-result");
  if (state.hotel) {
    return box.replaceChildren(el("p", { className: "hint", textContent: state.hotel.address }),
      button(directions(`${state.hotel.lat},${state.hotel.lon}`, "transit"), "🏨 Take me to my hotel"));
  }
  const input = el("input", { placeholder: "Hotel name or address", ariaLabel: "Hotel name or address" });
  const save = el("button", { className: "ghost", textContent: "Save my hotel" });
  save.onclick = () => busy(save, async () => {
    if (input.value.trim().length < 2) throw new Error("Type your hotel's name or address.");
    const options = await api("POST", "/api/places/search", { query: input.value.trim(), city: $("city").value });
    if (!options.length) throw new Error("Not found. Try the street address.");
    state.hotel = options[0];
    persist();
    renderHotel();
    renderHotelHelp();
  });
  box.replaceChildren(input, save);
}

const readJson = async (path) => (await fetch(path)).json();

async function renderHelp() {
  const city = $("city").value.trim();
  const key = city.toLowerCase();
  renderHotelHelp();
  $("guide-city").textContent = city || "your city";

  const numbers = await readJson("/static/guides/emergency.json");
  const countries = COUNTRY[key] ? [COUNTRY[key]] : Object.keys(numbers);
  $("emergency").replaceChildren(...countries.map((country) => el("div", {},
    el("a", { className: "sos", href: `tel:${numbers[country].number}`, textContent: `🆘 Call ${numbers[country].number} (${country})` }),
    el("small", {}, link(numbers[country].source, "official source")))));

  if (!GUIDES[key]) {
    return $("guide").replaceChildren(el("p", { className: "card hint", textContent: "No city card for this city yet. New York is the first." }));
  }
  const guide = await readJson(GUIDES[key]);
  $("guide").replaceChildren(...guide.sections.map((section) => el("details", { className: "card" },
    el("summary", { textContent: `${section.icon} ${section.title}` }),
    ...section.items.map((item) => el("p", {}, `${item.text} `, link(item.source, "source"))))),
  el("p", { className: "hint", textContent: `Checked on ${guide.checked}. Fares change, so confirm at the source.` }));
}

$("nearby").replaceChildren(...NEARBY.map(([icon, label, filter]) => {
  const tile = el("button", {}, el("span", { textContent: icon }), label);
  tile.onclick = () => busy(tile, () => findNearby(label, filter));
  return tile;
}));
