"use strict";
// The whole trip written out, hotel to hotel. Times and fares come from the plan and the
// sourced fare pages; allowances are rules of thumb and are said to be estimates.

const FOOD = new Set(["restaurant", "fast_food", "food_court", "deli", "delicatessen", "pub"]);
const mins = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const hhmm = (total) => {
  const t = ((Math.round(total / 5) * 5) % 1440 + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

// The same rough estimate the planner uses: walk when close, otherwise transit.
function hop(a, b) {
  const km = (metres([a.lat, a.lon], b.lat, b.lon) / 1000) * 1.3;
  return km <= 1.6 ? { minutes: Math.ceil((km / 4.8) * 60), walk: true } : { minutes: Math.ceil(8 + (Math.min(km, 8) / 16) * 60 + (Math.max(km - 8, 0) / 30) * 60), walk: false };
}

const onIsland = (place) => /Staten Island/.test(place.address);

// Extra time a straight-line estimate cannot know about.
function allowance(from, to, leaving, weekday, walk) {
  const extra = [];
  if (!walk && weekday && ((leaving >= 420 && leaving < 600) || (leaving >= 960 && leaving < 1200))) extra.push([15, "rush hour"]);
  if (onIsland(from) !== onIsland(to)) extra.push([25, "the Staten Island Ferry"]);
  return { minutes: extra.reduce((sum, [n]) => sum + n, 0), why: extra.map(([n, reason]) => `${n} min for ${reason}`).join(" and ") };
}

function clothing(day) {
  if (!day || day.high == null) return "";
  const text = day.high <= 8 ? "Wear a warm coat, hat and gloves." : day.high <= 16 ? "Take a warm layer."
    : day.high >= 28 ? "Wear light clothes and carry water." : "A light layer is enough.";
  return `${text}${(day.rain_chance ?? 0) >= 50 ? " Take an umbrella." : ""}`;
}

function travelStep(from, to, leaving, weekday, newYork) {
  const leg = hop(from, to);
  const extra = allowance(from, to, leaving, weekday, leg.walk);
  const total = leg.minutes + extra.minutes;
  const how = leg.walk ? `walk about ${total} min` : `about ${total} min by public transport${newYork ? ", $3" : ""}`;
  const ferry = newYork && onIsland(from) !== onIsland(to)
    ? " The Staten Island Ferry is free and runs between St. George and Whitehall in Manhattan." : "";
  const chips = [`${total} min`, leg.walk ? "Free" : newYork ? "$3" : "Fare not known", ...(ferry ? ["Includes free ferry"] : [])];
  return {
    total, walk: leg.walk, chips, icon: leg.walk ? "🚶" : ferry ? "⛴️" : "🚇",
    text: `${how[0].toUpperCase()}${how.slice(1)}.${extra.why ? ` Includes ${extra.why}.` : ""}${ferry}`,
    url: `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", origin: `${from.lat},${from.lon}`, destination: `${to.lat},${to.lon}`, travelmode: leg.walk ? "walking" : "transit" })}`,
  };
}

const search = (what, place) =>
  `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: `${what} near ${place.name}, ${streetAddress(place)}` })}`;

// One day as a list of timed lines: {time, title, text, url, link}
function writeDay(day, d) {
  const hotel = state.hotel;
  const newYork = (state.trip.city || "").trim().toLowerCase() === "new york";
  const weekday = new Date(`${day.date}T12:00`).getDay() % 6 !== 0;
  const about = season.days.find((s) => s.date === day.date);
  const lines = [];
  const weather = about?.high == null ? "" :
    `${about.kind === "forecast" ? "Forecast" : "Usual for this week"}: ${degrees(about.high)}, low ${degrees(about.low)}${about.rain_chance == null ? "" : `, ${about.rain_chance}% rain or snow`}. ${clothing(about)}`;
  const heads = [...(about?.events ?? []).map((e) => `${e.name}: ${e.note}`), ...(about?.notes ?? [])];

  let here = hotel;
  let free = null; // when the traveller can next set off
  let rides = 0;
  // a meal stop that runs into the middle of the day counts as lunch
  let lunched = day.stops.some((s) => FOOD.has(s.place.category) && mins(s.arrive) < 900 && mins(s.leave) > 690);
  for (const [n, stop] of day.stops.entries()) {
    const arrive = mins(stop.arrive);
    if (here) {
      let step = travelStep(here, stop.place, free ?? arrive - 60, weekday, newYork);
      let leave = arrive - step.total - 10;
      if (free != null && leave < free && !stop.fixed) leave = free;
      // lunch goes between two stops, when the middle of the day falls there
      if (!lunched && free != null && free >= 690 && free < 900) {
        lines.push({ kind: "meal", icon: "🍜", time: hhmm(free), title: "Lunch", text: "About 45 minutes. Pick somewhere close by before moving on.", url: search("lunch", here), link: "Find lunch nearby" });
        free += 45;
        leave = Math.max(leave, free);
        lunched = true;
      }
      step = travelStep(here, stop.place, leave, weekday, newYork);
      rides += step.walk ? 0 : 1;
      lines.push({ time: hhmm(leave), title: n === 0 ? `Leave ${here.name}` : `Go to ${stop.place.name}`, kind: "move", from: here, to: stop.place, walk: step.walk, icon: step.icon, chips: step.chips, text: step.text, url: step.url, link: "Directions" });
      free = leave + step.total;
    }
    const start = stop.fixed ? arrive : Math.max(arrive, free ?? arrive);
    const length = mins(stop.leave) - arrive + (arrive > mins(stop.leave) ? 1440 : 0);
    lines.push({
      kind: "stop", place: stop.place, icon: EMOJI[stop.place.category] ?? "📍", chips: [`${length} min`, closing(stop.hours_note)],
      time: hhmm(start), title: stop.place.name,
      text: `Stay about ${length} min, until ${hhmm(start + length)}. ${streetAddress(stop.place)}, ${closing(stop.hours_note)}.${stop.warning ? ` Warning: ${stop.warning}.` : ""}`,
      url: stop.place.website || stop.place.source_url, link: stop.place.website ? "Website" : "Map entry",
    });
    free = start + length;
    here = stop.place;
  }
  if (hotel && day.stops.length) {
    if (free >= 1080) lines.push({ kind: "meal", icon: "🍽️", time: hhmm(free), title: "Dinner", text: "Eat before heading back.", url: search("dinner", here), link: "Find dinner nearby" });
    const leave = free >= 1080 ? free + 60 : free;
    const step = travelStep(here, hotel, leave, weekday, newYork);
    rides += step.walk ? 0 : 1;
    lines.push({ kind: "move", icon: "🏨", from: here, to: hotel, walk: step.walk, chips: step.chips, time: hhmm(leave), title: `Head back to ${hotel.name}`, text: `${step.text} Back by about ${hhmm(leave + step.total)}.`, url: step.url, link: "Directions" });
  }
  for (const event of day.events ?? []) {
    const at = event.time ? lines.findIndex((line) => line.time > event.time) : 0;
    lines.splice(at < 0 ? lines.length : at, 0, { kind: "event", icon: "✈️", time: event.time ?? "", title: event.text, text: "" });
  }
  return {
    title: `Day ${d + 1}: ${dayName(day.date)}`, weather, heads, lines, about, number: d + 1, date: day.date,
    fares: newYork && rides ? `Public transport for the day: about $${rides * 3} for ${plural(rides, "ride")}.` : "",
  };
}

function itineraryText(days) {
  return days.map((day) => [day.title, day.weather, ...day.heads,
    ...(day.lines.length ? day.lines.map((l) => `${l.time}  ${l.title}. ${l.text}`) : ["A free day."]), day.fares]
    .filter(Boolean).join("\n")).join("\n\n");
}

const sky = (about) => !about || about.high == null ? "🗓️" : (about.rain_chance ?? 0) >= 50 ? "🌧️" : about.high <= 8 ? "❄️" : about.high >= 28 ? "☀️" : "⛅";

function lineView(line, date) {
  const chips = el("div", { className: "chips-row" }, ...(line.chips ?? []).map((chip) => el("span", { textContent: chip })));
  const action = line.url ? link(line.url, line.link) : "";
  if (action) action.className = "act";
  if (line.kind === "move") {
    return el("div", { className: `tl tl-move${line.now ? " now" : ""}` }, el("i", { textContent: line.icon }),
      el("div", {}, el("small", {}, el("time", { textContent: line.time }), ` ${line.title}`), chips,
        ...(line.walk ? [walkButton(line.to), action] : [stepsButton(line.from, line.to, `${date}T${line.time}`), action])));
  }
  return el("div", { className: `tl tl-${line.kind}${line.now ? " now" : ""}` }, el("i", { textContent: line.icon }),
    el("div", { className: "tl-card" }, ...(line.place ? [cover(line.place)] : []),
      el("div", { className: "tl-body" }, el("time", { textContent: line.time }), el("strong", { textContent: line.title }),
        ...(line.kind === "stop" ? [chips, el("small", { textContent: streetAddress(line.place) })] : [el("small", { textContent: line.text })]), action)));
}

function dayView(day) {
  const { about } = day;
  const head = el("header", { className: "day-head" },
    el("div", {}, el("small", { textContent: `DAY ${day.number}` }), el("h3", { textContent: dayName(day.date) }),
      el("small", { textContent: about?.high == null ? "Weather not available" : `${about.kind === "forecast" ? "Forecast" : "Usual"} · ${clothing(about)}` })),
    el("div", { className: "temp" }, el("span", { textContent: sky(about) }), el("strong", { textContent: about?.high == null ? "" : degrees(about.high) })));
  const moves = day.lines.filter((line) => line.kind === "move");
  const summary = moves.length && state.hotel
    ? [el("p", { className: "glance", textContent: `Out ${moves[0].time} · last leg ${moves.at(-1).time} · ${plural(day.lines.filter((l) => l.kind === "stop").length, "stop")}` })] : [];
  markNow(day);
  return el("section", { className: "written" }, head, ...summary,
    ...day.heads.map((text) => el("p", { className: "heads", textContent: `⚠️ ${text}` })),
    ...(day.lines.length ? day.lines.map((line) => lineView(line, day.date)) : [el("p", { className: "hint", textContent: "🛋️ Nothing planned. A free day." })]),
    ...(day.fares ? [el("p", { className: "total", textContent: `💳 ${day.fares}` })] : []));
}

// On a travel day, the line you are on right now is highlighted.
function markNow(day) {
  const [date, time] = localNow().split("T");
  if (date !== day.date) return;
  const current = day.lines.filter((line) => line.time <= time).at(-1);
  if (current) current.now = true;
}

function showItinerary() {
  const days = state.plan.days.map(writeDay);
  const box = openSheet("Your itinerary");
  const share = el("button", { textContent: "Copy or share as text" });
  share.onclick = async () => {
    const text = itineraryText(days);
    if (navigator.share) return navigator.share({ text }).catch(() => {});
    await navigator.clipboard.writeText(text);
    status("Copied.");
  };
  const shown = el("div");
  const tabs = el("div", { className: "chips day-tabs" }, ...days.map((day, i) => el("button", { textContent: `Day ${i + 1}` })));
  const open = (i) => {
    [...tabs.children].forEach((tab, n) => tab.classList.toggle("on", n === i));
    shown.replaceChildren(dayView(days[i]));
  };
  [...tabs.children].forEach((tab, i) => { tab.onclick = () => open(i); });
  const today = days.findIndex((day) => day.date === localNow().split("T")[0]);
  open(today >= 0 ? today : focusDay ?? 0);
  box.replaceChildren(
    el("p", { className: "hint", textContent: state.hotel
      ? "Times are estimates. There is no live traffic, so check directions before you leave."
      : "Add your hotel to start and end each day there. Times are estimates, with no live traffic." }),
    tabs, shown,
    share);
}
