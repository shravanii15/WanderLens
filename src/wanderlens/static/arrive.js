"use strict";
// Real transit steps (from Transitous), and the arrival plan from airport to hotel.

const AIRPORTS = {
  // the AirTrain is missing from the timetable data, so it is written as the first step
  JFK: { name: "JFK Airport", lat: 40.6446, lon: -73.7797,
    via: { name: "Jamaica station", lat: 40.7003, lon: -73.808, minutes: 20, source: "https://www.mta.info/guides/airports/jfk" } },
  LGA: { name: "LaGuardia Airport", lat: 40.7738, lon: -73.872 },
  EWR: { name: "Newark Airport", lat: 40.6895, lon: -74.1745 },
};
const RIDE = { SUBWAY: ["🚇", "Subway"], METRO: ["🚇", "Metro"], BUS: ["🚌", "Bus"], FERRY: ["⛴️", "Ferry"], TRAM: ["🚊", "Tram"],
  RAIL: ["🚆", "Train"], REGIONAL_RAIL: ["🚆", "Train"], SUBURBAN: ["🚆", "Train"], WALK: ["🚶", "Walk"] };

// the colours on New York's station signs, so a badge matches what you look for
const SUBWAY = [["ACE", "#0039a6"], ["BDFM", "#ff6319"], ["G", "#6cbe45"], ["JZ", "#996633"], ["L", "#a7a9ac"],
  ["NQRW", "#fccc0a"], ["123", "#ee352e"], ["456", "#00933c"], ["7", "#b933ad"]];

// timetables shout: "GOETHALS RD NORTH/SOUTH AV" reads better as "Goethals Rd North / South Av"
function tidy(name) {
  if (!name || name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/\//g, " / ").replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function badge(step, word) {
  const express = /^(SIM|BM|QM|BxM|X)\d/.test(step.line ?? "");
  const node = el("b", { className: "badge-line", textContent: step.mode === "FERRY" || !step.line ? word : step.line });
  const colour = step.mode === "SUBWAY" ? SUBWAY.find(([lines]) => lines.includes(step.line?.[0]))?.[1] : null;
  node.style.background = colour ?? (step.mode === "FERRY" ? "#0f6e8c" : express ? "#00703c" : "#1d4f91");
  if (colour === "#fccc0a") node.style.color = "#1d1a17";
  return node;
}

function stepLine(step) {
  const [emoji, word] = RIDE[step.mode] ?? ["🚆", "Ride"];
  if (step.mode === "WALK") {
    return el("li", { className: "walk" }, el("time", { textContent: step.depart }),
      el("span", { textContent: `${emoji} Walk ${step.minutes} min to ${tidy(step.destination)}` }));
  }
  const towards = tidy(step.towards?.split(" via ")[0]);
  const stop = (label, name) => el("p", {}, el("small", { textContent: label }), el("span", { textContent: tidy(name) }));
  return el("li", { className: "ride" }, el("time", { textContent: step.depart }),
    el("div", { className: "ride-card" },
      el("div", { className: "ride-head" }, badge(step, word), el("span", { textContent: towards ? `to ${towards}` : word })),
      stop("Get on", step.origin), stop("Get off", step.destination),
      el("em", { textContent: `${emoji} ${plural(step.stops, "stop")} · ${step.minutes} min` })));
}

function journeyView(journey) {
  const express = journey.steps.some((s) => /^(SIM|BM|QM|BxM|X)\d/.test(s.line ?? ""));
  return el("div", { className: "journey" },
    el("p", { className: "journey-sum" }, el("strong", { textContent: `${journey.minutes} min` }), ` ${journey.depart} → ${journey.arrive}`),
    ...(journey.timetable_of ? [el("p", { className: "note", textContent: `🗓️ Times are from ${dayName(journey.timetable_of, "short")}. Check again nearer your date.` })] : []),
    ...(express ? [el("p", { className: "note" }, "💳 Express bus: $7.25, not $3. ", link("https://www.mta.info/fares-tolls/subway-bus", "Fare"))] : []),
    el("ol", {}, ...journey.steps.map(stepLine)),
    el("small", { className: "by" }, "Directions by ", link("https://transitous.org/sources/", "Transitous"), ". Check the signs."));
}

async function fetchJourney(from, to, when) {
  const { journey } = await api("POST", "/api/transit", { start: [from.lat, from.lon], end: [to.lat, to.lon], when, zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  if (!journey) throw new Error("No public transport route found. Use Google Maps.");
  return journey;
}

// Fetched only when asked for: the free service has a daily limit.
function stepsButton(from, to, when) {
  const node = el("button", { className: "ghost steps", textContent: "Show every step" });
  node.onclick = () => busy(node, async () => {
    const journey = await fetchJourney(from, to, when);
    node.replaceWith(journeyView(journey));
  });
  return node;
}

function prepareArrival() {
  if (!$("landing").value) {
    const day = state.trip?.start_date ?? $("start").value;
    $("landing").value = day ? `${day}T14:00` : localNow();
  }
}

const clockAfter = (when, minutes) => {
  const [hours, mins] = when.slice(11).split(":").map(Number);
  const total = hours * 60 + mins + minutes;
  const date = new Date(`${when.slice(0, 10)}T12:00Z`);
  date.setUTCDate(date.getUTCDate() + Math.floor(total / 1440));
  return `${date.toISOString().slice(0, 10)}T${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

async function planArrival() {
  const airport = AIRPORTS[$("airport").value];
  const landing = $("landing").value;
  if (!landing) throw new Error("Choose when you land.");
  const hotel = state.hotel;
  if (!hotel) {
    $("arrive-hotel").replaceChildren(el("p", { className: "hint", textContent: "First, which hotel? Type it and pick it from the list." }),
      el("input", { id: "arrive-hotel-name", placeholder: "Hotel name or address", ariaLabel: "Hotel" }));
    const find = el("button", { className: "ghost", textContent: "Find my hotel" });
    const choices = el("div");
    find.onclick = () => busy(find, () => chooseHotel($("arrive-hotel-name").value, choices, () => {
      persist();
      renderHotel();
      $("arrive-hotel").replaceChildren();
      busy($("arrive"), planArrival);
    }));
    $("arrive-hotel").append(find, choices);
    return;
  }

  const buffer = Number($("flight").value);
  const leave = clockAfter(landing, buffer);
  const box = openSheet("Your arrival");
  box.replaceChildren(el("p", { className: "hint", textContent: "Checking timetables and fares…" }));
  const body = { start: [airport.lat, airport.lon], end: [hotel.lat, hotel.lon], when: leave };
  const { via } = airport;
  const [transit, fares] = await Promise.allSettled([
    fetchJourney(via ?? airport, hotel, via ? clockAfter(leave, via.minutes) : leave), api("POST", "/api/route", body)]);
  const option = (mode) => fares.value?.options.find((o) => o.mode === mode);
  const taxi = option("taxi");
  const hour = Number(leave.slice(11, 13));

  const step = (time, title, text) => el("div", { className: "way" }, el("div", { className: "way-head" }, el("strong", { textContent: title }),
    el("span", { className: "price", textContent: time })), el("small", { textContent: text }));
  const cards = [
    step(landing.slice(11), `Land at ${airport.name}`, "Turn off airplane mode and get online."),
    step(leave.slice(11), "Ready to leave", `About ${buffer} min for ${buffer > 45 ? "immigration, bags and customs" : "bags"}. A rule of thumb: queues vary a lot.`),
  ];

  const ride = el("div", { className: "way" }, el("div", { className: "way-head" }, el("strong", { textContent: "Public transport (cheaper)" }),
    el("span", { className: "price", textContent: option("transit")?.price ?? "" })));
  if (via) {
    ride.append(el("p", {}, `${leave.slice(11)} · Follow the AirTrain signs and ride to ${via.name}. Allow about ${via.minutes} min. You pay $8.75 when you leave the AirTrain. `,
      link(via.source, "official guide")));
  }
  if (transit.status === "fulfilled") ride.append(journeyView(transit.value));
  else ride.append(el("small", { textContent: transit.reason.message }));
  const maps = (mode) => `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", origin: `${airport.lat},${airport.lon}`, destination: `${hotel.lat},${hotel.lon}`, travelmode: mode })}`;
  ride.append(button(maps("transit"), "Open in Google Maps"));
  cards.push(ride);

  if (taxi) {
    cards.push(el("div", { className: "way" }, el("div", { className: "way-head" }, el("strong", { textContent: "Yellow taxi (easier with bags)" }),
      el("span", { className: "price", textContent: taxi.price ?? "" })),
    el("small", { textContent: `About ${taxi.minutes} min without traffic, so arrive around ${clockAfter(leave, taxi.minutes).slice(11)} or later.` }),
    ...taxi.notes.map((note) => el("small", { textContent: note })),
    el("small", { textContent: "Use only the official taxi line, and show the driver the address below." }),
    ...(taxi.source ? [el("small", {}, link(taxi.source, "official fare"))] : [])));
  }
  cards.push(step("", hotel.name, streetAddress(hotel)));
  if (hour >= 22 || hour < 6) cards.push(el("p", { className: "heads", textContent: "Late arrival: tell your hotel, and consider the taxi." }));
  box.replaceChildren(...cards);
}

$("arrive").onclick = () => busy($("arrive"), planArrival);
