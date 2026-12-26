"use strict";
// Get me there: ways and prices from where you are to a place.

const MAPS_MODE = { walk: "walking", transit: "transit", taxi: "driving" };
const WAY_ICONS = { walk: "🚶", transit: "🚇", taxi: "🚕" };

// Cheapest and fastest come from the figures. The pick is a plain rule, and says why.
function choose(ways) {
  const walk = ways.find((w) => w.mode === "walk");
  const transit = ways.find((w) => w.mode === "transit");
  const taxi = ways.find((w) => w.mode === "taxi");
  const dollars = (w) => (w.price === "Free" ? 0 : Number(w.price?.match(/[\d.]+/)?.[0] ?? Infinity));
  const cheapest = ways.filter((w) => dollars(w) < Infinity).sort((a, b) => dollars(a) - dollars(b))[0];
  const fastest = ways.filter((w) => w.minutes).sort((a, b) => a.minutes - b.minutes)[0];
  const late = new Date().getHours() >= 23 || new Date().getHours() < 5;
  let best = walk, why = "it is a short walk and free.";
  if (!walk || walk.minutes > 20) {
    if (transit?.minutes && (!taxi?.minutes || transit.minutes <= taxi.minutes * 2 + 10) && !(late && taxi)) {
      [best, why] = [transit, "far cheaper than a taxi and not much slower."];
    } else if (taxi) {
      [best, why] = [taxi, late ? "it is late, so door to door is easier." : "public transport takes much longer here."];
    } else {
      [best, why] = [transit, "the practical way for this distance."];
    }
  }
  return { cheapest, fastest, best, why };
}

function mapButton(text, run) {
  const node = el("button", { className: "go", textContent: text });
  node.onclick = run;
  return node;
}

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
    const when = localNow();
    const route = await api("POST", "/api/route", { start, end: [place.lat, place.lon], when });
    // the timetable gives transit its real time; without it the other ways still show
    // the JFK AirTrain is not in the timetable, so ride the timetable to its station and add it
    const port = Object.values(AIRPORTS).find((a) => a.via && metres([place.lat, place.lon], a.lat, a.lon) < 2500);
    const journey = route.options.some((option) => option.mode === "transit")
      ? await fetchJourney({ lat: start[0], lon: start[1] }, port?.via ?? place, when).catch(() => null) : null;
    const extra = port ? port.via.minutes : 0;
    const ways = route.options.map((option) => ({ ...option,
      minutes: option.mode === "transit" ? (journey ? journey.minutes + extra : null) : option.minutes }));
    const picked = choose(ways);

    const cards = new Map(ways.map((option) => [option.mode, el("div", { className: option.mode === picked.best?.mode ? "way best" : "way" },
      el("div", { className: "way-head" }, el("strong", { textContent: `${WAY_ICONS[option.mode]} ${option.title}` }),
        el("span", { className: "price", textContent: option.price ?? "No price" })),
      ...(option.mode === picked.best?.mode ? [el("small", { className: "why", textContent: `⭐ Our pick: ${picked.why}` })] : []),
      ...(option.minutes ? [el("small", { textContent: `About ${option.minutes} min${option.mode === "taxi" ? " without traffic" : ""}` })] : []),
      ...option.notes.map((note) => el("small", { textContent: note })),
      ...(option.source ? [el("small", {}, link(option.source, "official fare"))] : []),
      ...(option.mode === "walk" ? [walkButton(place)] : []),
      ...(option.mode === "taxi" ? [mapButton("🚗 Drive it on our map", () => walkWith(place, "drive"))] : []),
      ...(option.mode === "transit" ? [journey ? journeyView(journey) : stepsButton({ lat: start[0], lon: start[1] }, place, when)] : []),
      ...(option.mode === "transit" && journey ? [mapButton("🗺️ Follow it on our map", () => walkWith(port?.via ?? place, "transit", journey))] : []),
      ...(option.mode === "transit" && journey && port ? [el("small", {}, `Then ride the AirTrain from ${port.via.name} to ${port.name}, about ${extra} min. `,
        link(port.via.source, "official guide"))] : []),
      el("small", { className: "elsewhere" }, link(`https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", origin: start.join(","), destination, travelmode: MAPS_MODE[option.mode] })}`,
        `or open in Google Maps`)))]));

    // all the ways side by side; a tap jumps to the details
    const compare = el("div", { className: "compare" }, ...ways.map((option) => {
      const tags = [option.mode === picked.cheapest?.mode && "Cheapest", option.mode === picked.fastest?.mode && "Fastest",
        option.mode === "taxi" && "Door to door"].filter(Boolean);
      const tile = el("button", { className: option.mode === picked.best?.mode ? "best" : "" },
        el("span", { textContent: WAY_ICONS[option.mode] }), el("strong", { textContent: option.minutes ? `${option.minutes} min` : "–" }),
        el("small", { textContent: option.price ?? "No price" }), ...tags.map((tag) => el("em", { textContent: tag })));
      tile.onclick = () => cards.get(option.mode).scrollIntoView({ behavior: "smooth", block: "start" });
      return tile;
    }));
    const distance = `${from} · ${route.km} km ${route.from_roads ? "by road" : "(rough estimate)"}`;
    const first = picked.best ? [cards.get(picked.best.mode)] : [];
    box.replaceChildren(el("p", { className: "hint", textContent: distance }), compare, ...first,
      ...[...cards.values()].filter((card) => !first.includes(card)),
      el("p", { className: "hint", textContent: `${route.city ? `${route.city} fares checked on ${route.checked}. ` : ""}Your location goes to WanderLens, OpenStreetMap routing and Transitous to work this out. It is not saved.` }));
  } catch (error) {
    say(error instanceof TypeError ? "No connection. Try again." : error.message);
    box.append(button(directions(destination, "transit"), "Open in Google Maps"));
  }
}

// Places around you when location is allowed, otherwise in the city picked for the trip.
async function findNear(query) {
  const near = await here().catch(() => null);
  return api("POST", "/api/places/search", { query, city: $("city").value, near });
}

$("where-find").onclick = () => busy($("where-find"), async () => {
  const query = $("where").value.trim();
  if (query.length < 2) throw new Error("Type where you want to go.");
  const found = await findNear(query);
  if (!found.length) throw new Error("Not found. Try the street address.");
  $("where-results").replaceChildren(...found.map((place) => {
    const pick = el("button", { className: "ghost result" }, el("strong", { textContent: place.name }),
      el("small", { textContent: place.address }));
    pick.onclick = () => getThere(place);
    return pick;
  }));
});

$("where").onkeydown = (event) => { if (event.key === "Enter") $("where-find").click(); };
