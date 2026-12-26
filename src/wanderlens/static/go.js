"use strict";
// Get me there: ways and prices from where you are to a place.

const WAY_NAMES = { walk: "Walk", transit: "Transit", taxi: "Taxi" };
const MAPS_MODE = { walk: "walking", transit: "transit", taxi: "driving" };

function goButton(place, text = "Get me there") {
  const node = el("button", { className: "go", textContent: text });
  node.onclick = () => getThere(place);
  return node;
}

// local time without a zone, the way the server expects it
const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

async function getThere(place) {
  const box = openSheet(`To ${place.name}`);
  const say = (text) => box.replaceChildren(el("p", { className: "hint", textContent: text }));
  const destination = `${place.lat},${place.lon}`;
  say("Finding your location…");
  try {
    let start;
    let from = "From where you are";
    try {
      start = await here();
    } catch (error) {
      if (!state.hotel || state.hotel.place_id === place.place_id) throw error;
      start = [state.hotel.lat, state.hotel.lon];
      from = `From your hotel, ${state.hotel.name}`;
    }
    say("Working out your options…");
    const route = await api("POST", "/api/route", { start, end: [place.lat, place.lon], when: localNow() });
    const cards = route.options.map((option) => el("div", { className: "way" },
      el("div", { className: "way-head" }, el("strong", { textContent: option.title }),
        el("span", { className: "price", textContent: option.price ?? "No price" })),
      ...(option.minutes ? [el("small", { textContent: `About ${option.minutes} min${option.mode === "taxi" ? " without traffic" : ""}` })] : []),
      ...option.notes.map((note) => el("small", { textContent: note })),
      ...(option.source ? [el("small", {}, link(option.source, "official fare"))] : []),
      ...(option.mode === "walk" ? [walkButton(place)] : []),
      ...(option.mode === "transit" ? [stepsButton({ lat: start[0], lon: start[1] }, place, localNow())] : []),
      button(`https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", origin: start.join(","), destination, travelmode: MAPS_MODE[option.mode] })}`,
        `${WAY_NAMES[option.mode]} route in Google Maps`)));
    const distance = `${from} · ${route.km} km ${route.from_roads ? "by road" : "(rough estimate)"}`;
    box.replaceChildren(el("p", { className: "hint", textContent: distance }), ...cards,
      el("p", { className: "hint", textContent: `${route.city ? `${route.city} fares checked on ${route.checked}. ` : ""}Your location goes to WanderLens and the OpenStreetMap routing service to work this out. It is not saved.` }));
  } catch (error) {
    say(error instanceof TypeError ? "No connection. Try again." : error.message);
    box.append(button(directions(destination, "transit"), "Open in Google Maps"));
  }
}

$("where-find").onclick = () => busy($("where-find"), async () => {
  const query = $("where").value.trim();
  if (query.length < 2) throw new Error("Type where you want to go.");
  const found = await api("POST", "/api/places/search", { query, city: $("city").value });
  if (!found.length) throw new Error("Not found. Try the street address.");
  $("where-results").replaceChildren(...found.map((place) => {
    const pick = el("button", { className: "ghost result" }, el("strong", { textContent: place.name }),
      el("small", { textContent: place.address }));
    pick.onclick = () => getThere(place);
    return pick;
  }));
});

$("where").onkeydown = (event) => { if (event.key === "Enter") $("where-find").click(); };
