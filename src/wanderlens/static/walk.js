"use strict";
// Walk with me: a live map that follows you, and a camera view with an arrow to the next turn.
// The camera picture never leaves the phone. The arrow comes from GPS and the compass.

let walker = null; // the walk on screen, if any

function walkButton(place) {
  const node = el("button", { className: "go walk-go", textContent: "🚶 Walk with me" });
  node.onclick = () => walkWith(place);
  return node;
}

// degrees clockwise from north
function bearing([lat1, lon1], [lat2, lon2]) {
  const rad = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
  const x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad) - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

const gap = (a, b) => metres(a, b[0], b[1]);
const feet = (m) => (m < 160 ? `${Math.round(m * 3.28 / 10) * 10} ft` : `${(m / 1609).toFixed(1)} mi`);
const far = (m) => `${m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`} · ${feet(m)}`;
// where a spot sits on the route: metres walked along it, and metres off it
function onRoute(points, spot) {
  const flat = ([lat, lon]) => [(lon - spot[1]) * 111320 * Math.cos((spot[0] * Math.PI) / 180), (lat - spot[0]) * 111320];
  let walked = 0, best = { along: 0, off: Infinity };
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = flat(points[i - 1]);
    const [bx, by] = flat(points[i]);
    const length = Math.hypot(bx - ax, by - ay);
    const share = length ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / length ** 2)) : 0;
    const off = Math.hypot(ax + share * (bx - ax), ay + share * (by - ay));
    if (off < best.off) best = { along: walked + share * length, off };
    walked += length;
  }
  return { ...best, total: walked };
}

const TURNS = { LEFT: "⬅️ Turn left", RIGHT: "➡️ Turn right" };

function endWalk() {
  if (!walker) return;
  navigator.geolocation.clearWatch(walker.watch);
  removeEventListener("deviceorientation", walker.compass);
  walker.stream?.getTracks().forEach((track) => track.stop());
  walker.lock?.release().catch(() => {});
  walker.map?.remove();
  walker.box.remove();
  window.speechSynthesis?.cancel();
  walker = null;
}

// The stop in your plan you have just reached, today's if the place is on two days.
function plannedStop(place) {
  const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
  const found = (state.plan?.days ?? []).flatMap((day) => day.stops.map((stop, i) => ({ day, stop, next: day.stops[i + 1] })))
    .filter((entry) => entry.stop.place.place_id === place.place_id);
  return found.find((entry) => entry.day.date === today) ?? found[0];
}

// The arrival screen: the place's own photo, a passport stamp and what comes next.
function arrivalCard(place, walked) {
  const planned = plannedStop(place);
  const here = planned?.stop.place ?? place;
  const key = planned && `${planned.day.date}|${here.place_id}`;
  if (key && !stamps().has(key)) toggleStamp(key);

  const photo = cover(here, here.name);
  photo.querySelector(".cover-icon").textContent = EMOJI[here.category] ?? "📍";
  const date = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const stamp = el("div", { className: "arrival-stamp", ariaHidden: "true" },
    el("b", { textContent: "ARRIVED" }), el("span", { textContent: date }));
  const body = el("div", { className: "arrival-body" },
    el("small", { textContent: "You made it to" }), el("h2", { textContent: here.name }));
  if (walked) body.append(el("p", { textContent: `🚶 You walked ${walked}` }));
  if (key) body.append(el("p", { textContent: "📘 Stamp added to your day card" }));

  if (key) body.append(photoInput(key, "📸 Add your photo for the trip movie"));

  const next = planned?.next;
  if (next) {
    const minutes = next.travel_mode ? ` · about ${next.travel_minutes} min ${next.travel_mode === "walk" ? "on foot" : "by transit"}` : "";
    const onward = el("button", { textContent: `Next: ${next.place.name}${minutes}` });
    onward.onclick = () => {
      if (next.travel_mode === "walk") return walkWith(next.place);
      endWalk();
      getThere(next.place);
    };
    body.append(onward);
  }
  const done = el("button", { className: "ghost", textContent: "Done" });
  done.onclick = endWalk;
  body.append(done);
  return el("div", { className: "arrival", role: "dialog" }, photo, stamp, body);
}

const ALONG = [
  ["🍽️", "Food", '["amenity"~"^(restaurant|cafe|fast_food)$"]'],
  ["🚻", "Toilets", '["amenity"="toilets"]'],
  ["💊", "Pharmacy", '["amenity"="pharmacy"]'],
];
const ARROWS = { LEFT: "⬅️", RIGHT: "➡️" };

// an icon that says what kind of food it is, from OpenStreetMap's own tags
const CUISINE = [[/coffee|cafe/, "☕"], [/pizza|italian/, "🍕"], [/burger/, "🍔"], [/sushi|japanese/, "🍣"], [/ramen|noodle|chinese|thai/, "🍜"],
  [/mexican|taco/, "🌮"], [/bagel/, "🥯"], [/indian/, "🍛"], [/ice_cream/, "🍨"], [/bakery|donut|dessert/, "🥐"]];
const foodIcon = (tags = {}) => CUISINE.find(([kind]) => kind.test(`${tags.cuisine} ${tags.amenity}`))?.[1] ?? "🍽️";
// sights with their own Wikidata entry, which is a fair sign they are worth a look
const SIGHTS = '["wikidata"][~"^(tourism|historic|amenity|leisure)$"~"^(attraction|museum|gallery|viewpoint|artwork|memorial|monument|theatre|library|marketplace|place_of_worship|park|garden)$"]';
const SIGHT_ICONS = { museum: "🖼️", gallery: "🎨", theatre: "🎭", library: "📚", marketplace: "🛍️", place_of_worship: "⛪", park: "🌳", garden: "🌷", viewpoint: "🌆" };

// the spot this many metres along the route
function pointAt(points, metresAlong) {
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const length = gap(points[i - 1], points[i]);
    if (length && walked + length >= metresAlong) {
      const share = (metresAlong - walked) / length;
      return points[i - 1].map((v, k) => v + share * (points[i][k] - v));
    }
    walked += length;
  }
  return points[points.length - 1];
}

// The one map screen, however you are going. `journey` is the transit trip to follow.
async function walkWith(place, mode = "walk", journey = null) {
  const driving = mode === "drive", riding = mode === "transit";
  endWalk();
  sound("whoosh"); // inside the tap, so later chimes are allowed
  if (mode === "walk") clip("walk");
  // iPhones ask for the compass, and only from a tap: it is what turns the map
  const compass = window.DeviceOrientationEvent?.requestPermission?.().catch(() => "denied");
  const goal = [place.lat, place.lon];
  const going = driving ? "🚗" : riding ? "🚌" : "🚶";
  const arrowSign = el("span", { className: "walk-sign", textContent: going });
  const headline = el("strong", { textContent: "Finding you…" });
  const detail = el("small", { textContent: `To ${place.name}` });
  const eta = el("strong");
  const rest = el("small");
  const togo = el("small", { className: "walk-togo" });
  // a round button with its name under it
  const tool = (name, label, tint) => {
    const node = el("button", { className: `tool ${tint}` }, el("i", {}, icon(name)), el("small", { textContent: label }));
    node.rename = (text) => { node.lastChild.textContent = text; };
    return node;
  };
  const lens = tool("photo", "Camera", "ink");
  const voice = tool("sound", muted ? "Muted" : "Voice", "ink");
  const list = tool("steps", "Steps", "ink");
  voice.classList.toggle("off", muted);
  const stop = el("button", { className: "walk-end", ariaLabel: "End directions" }, icon("close"));
  const style = el("button", { className: "walk-style", ariaLabel: "Map colours and type", hidden: true }, icon("layers"));
  const back = el("button", { className: "walk-back", textContent: "◎ Back to me", hidden: true });
  const chips = ALONG.map(([, label]) => tool(label === "Food" ? "food" : label === "Toilets" ? "toilet" : "pharmacy", label, label.toLowerCase()));
  const panel = el("div", { className: "walk-panel", hidden: true });
  const video = el("video", { autoplay: true, muted: true, playsInline: true });
  const arrow = el("div", { className: "walk-arrow", textContent: "➤" });
  const canvas = el("div", { className: "walk-map" });
  const box = el("div", { id: "walk" }, canvas, video, arrow, style,
    el("div", { className: "walk-top" }, arrowSign, el("div", {}, headline, detail)),
    el("div", { className: "walk-bar" }, back,
      el("div", { className: "walk-head" }, cover(plannedStop(place)?.stop.place ?? place, place.name),
        el("div", { className: "walk-eta" }, eta, rest), stop),
      el("div", { className: "walk-track" }, el("b"), el("span", { textContent: going }), el("em", { textContent: "📍" })),
      togo, panel, el("div", { className: "walk-dock" }, ...(mode === "walk" ? [...chips, lens] : []), voice, list)));
  document.body.append(box);
  box.dataset.mode = mode;
  // how close counts as there, how early to warn of a turn, and how soon to re-route
  const near = driving ? { there: 45, now: 45, warn: 300, off: 80, again: 15000 } : { there: 30, now: 20, warn: 70, off: 70, again: 30000 };
  const me = { box, goal, place, points: null, turns: [], at: null, heading: null, asked: 0, arrived: false, following: false, turned: 0 };
  walker = me;
  stop.onclick = endWalk;

  const dragged = () => { me.following = false; back.hidden = false; };
  // the way you face, or failing a compass, the way the route goes
  const facing = () => me.heading ?? (me.at ? bearing(me.at, next()) : 0);
  const follow = (time) => { if (me.following && me.at) me.map?.follow(me.at, facing(), time); };
  back.onclick = () => { me.following = true; back.hidden = true; follow(); };

  // keep the screen awake: an iPhone stops sharing its location once it locks
  navigator.wakeLock?.request("screen").then((lock) => { me.lock = lock; }).catch(() => {});

  // the first route point a little way ahead of you, for the arrow to aim at
  const next = () => {
    if (!me.points) return goal;
    const { along } = onRoute(me.points, me.at);
    return me.points.find((_, i) => me.marks[i] > along + 18) ?? goal;
  };
  const point = () => {
    if (me.at && me.heading != null) arrow.style.transform = `rotate(${bearing(me.at, next()) - me.heading - 90}deg)`;
  };

  const spoken = (m) => (goal[1] < 0 ? `${Math.max(10, Math.round(m * 3.28 / 10) * 10)} feet` : `${Math.max(10, Math.round(m / 10) * 10)} metres`);
  const turnText = (turn) => `${TURNS[turn.direction].slice(3)}${turn.street ? ` onto ${turn.street}` : ""}`;

  // names are read from the map once it has drawn the streets concerned
  const nameStreets = () => {
    for (const turn of me.turns) turn.street ||= me.map?.streetAt(pointAt(me.points, turn.along + 25)) ?? "";
  };

  const showSteps = () => {
    if (riding) return panel.replaceChildren(journeyView(journey));
    nameStreets();
    const rows = me.turns.map((turn, i) => el("li", {}, el("span", { textContent: ARROWS[turn.direction] }),
      el("div", {}, turnText(turn), el("small", { textContent: `after ${far(turn.along - (me.turns[i - 1]?.along ?? 0))}` }))));
    rows.push(el("li", {}, el("span", { textContent: "📍" }), el("div", {}, `Arrive at ${place.name}`)));
    panel.replaceChildren(el("ol", {}, ...rows),
      link(directions(`${place.lat},${place.lon}`, driving ? "driving" : "walking"), "Compare this route in Google Maps"));
  };
  list.onclick = () => {
    if (!me.points) return status("The route is not ready yet.");
    panel.hidden = !panel.hidden && panel.dataset.showing === "steps";
    panel.dataset.showing = "steps";
    if (!panel.hidden) showSteps();
  };

  const showLooks = () => {
    const now = mapChoice();
    const option = (label, on, change, swatch) => {
      const node = el("button", { className: on ? "look on" : "look" }, ...(swatch ? [el("i")] : []), label);
      if (swatch) node.firstChild.style.background = `linear-gradient(135deg, ${swatch.land ?? "#f2efe9"} 45%, ${swatch.water ?? "#aad3df"} 45% 70%, ${swatch.major ?? "#fc6"} 70%)`;
      node.onclick = () => { me.map.wear(change); showLooks(); follow(500); };
      return node;
    };
    panel.replaceChildren(el("strong", { textContent: "Map colours" }),
      el("div", { className: "looks" }, ...Object.entries(LOOKS).map(([key, look]) => option(look.label, now.look === key, { look: key }, look))),
      el("strong", { textContent: "Map type" }),
      el("div", { className: "looks" }, option("3D, tilted", !now.flat, { flat: false }), option("Flat, from above", now.flat, { flat: true })));
    panel.hidden = false;
    panel.dataset.showing = "looks";
  };
  style.onclick = () => {
    if (!panel.hidden && panel.dataset.showing === "looks") panel.hidden = true;
    else showLooks();
  };

  voice.onclick = () => {
    muted = !muted;
    try { localStorage.setItem("wanderlens-muted", muted ? "1" : "0"); } catch { /* private mode */ }
    if (muted) window.speechSynthesis?.cancel();
    voice.rename(muted ? "Muted" : "Voice");
    voice.classList.toggle("off", muted);
  };

  // places from OpenStreetMap close to the line, nearest to it first
  const alongRoute = async (filter, within) => {
    const total = me.marks.at(-1);
    const elements = await overpass(filter, pointAt(me.points, total / 2), Math.min(1500, Math.round(total / 2) + 150));
    return elements.map((item) => {
      const tags = item.tags ?? {};
      const spot = { tags, lat: item.lat ?? item.center?.lat, lon: item.lon ?? item.center?.lon,
        name: tags["name:en"] ?? tags.name ?? (tags.amenity === "toilets" ? "Toilet" : undefined),
        hours: tags.opening_hours, id: `${item.type[0].toUpperCase()}${item.id}`, source: `https://www.openstreetmap.org/${item.type}/${item.id}` };
      return { ...spot, off: onRoute(me.points, [spot.lat, spot.lon]).off };
    }).filter((spot) => spot.name && spot.off < within && gap([spot.lat, spot.lon], goal) > 40).sort((a, b) => a.off - b.off);
  };
  const showSights = async () => {
    const spots = await alongRoute(SIGHTS, 130).catch(() => []);
    if (walker !== me || !me.map) return;
    // two pins on top of each other help nobody
    const apart = spots.filter((spot, i) => !spots.slice(0, i).some((other) => gap([spot.lat, spot.lon], [other.lat, other.lon]) < 60));
    me.nearby = apart.slice(0, 7); // announced as you pass them
    me.map.places(apart.slice(0, 7).map((spot) => ({ ...spot, photo: spot.tags.wikidata,
      icon: SIGHT_ICONS[spot.tags.amenity] ?? SIGHT_ICONS[spot.tags.tourism] ?? SIGHT_ICONS[spot.tags.leisure] ?? "🏛️" })), showSpot, "sights");
  };

  const showSpot = (spot) => {
    const go = el("button", { textContent: "Walk there instead" });
    go.onclick = () => walkWith({ name: spot.name, lat: spot.lat, lon: spot.lon, place_id: spot.id });
    const close = el("button", { className: "ghost", textContent: "Keep my route" });
    close.onclick = () => { panel.hidden = true; };
    panel.replaceChildren(el("strong", { textContent: `${spot.icon} ${spot.name}` }),
      el("small", {}, `${far(gap(me.at ?? goal, [spot.lat, spot.lon]))} from you${spot.hours ? ` · ${spot.hours}` : ""} · `,
        link(spot.source, "source")), go, close);
    panel.hidden = false;
    panel.dataset.showing = "spot";
  };

  let wanted = ""; // the chip switched on
  ALONG.forEach(([mark, label, filter], n) => {
    const chip = chips[n];
    chip.onclick = async () => {
      wanted = wanted === label ? "" : label;
      for (const other of chips) other.classList.toggle("on", other === chip && !!wanted);
      me.map?.places([], showSpot);
      panel.hidden = true;
      if (!wanted || !me.points) return;
      let near;
      try {
        near = await alongRoute(filter, 150);
      } catch {
        return status("The free map search is not answering. Try again in a moment.");
      }
      if (walker !== me || wanted !== label) return;
      const spots = near.slice(0, 14).map((spot) => ({ ...spot, icon: label === "Food" ? foodIcon(spot.tags) : mark }));
      if (!spots.length) return status(`No ${label.toLowerCase()} mapped along this route.`);
      me.map.places(spots, showSpot);
      dragged();
      me.map.overview(me.points);
    };
  });

  const draw = () => {
    if (!me.map || !me.at) return;
    const points = me.points ?? [me.at, goal];
    me.map.route(points, !!me.points);
    me.map.me(me.at, me.heading);
    // a look at the whole walk, then down to where you are
    me.map.overview([me.at, ...points]);
    setTimeout(() => {
      if (walker !== me || me.arrived || !back.hidden) return;
      nameStreets(); // the whole route is on screen now, so its street names are loaded
      me.following = true;
      follow(1400);
      setTimeout(() => { if (walker === me && me.points) { nameStreets(); update(); } }, 2500);
    }, 2200);
  };

  // transit comes with its route: draw it, and mark where to get on and off
  const rides = riding ? journey.steps.filter((step) => step.mode !== "WALK" && step.path.length) : [];
  const stopPins = () => rides.flatMap((step) => [
    { at: step.path[0], name: `Get on ${step.line ?? ""}`.trim(), icon: RIDE[step.mode]?.[0] ?? "🚆", step },
    { at: step.path.at(-1), name: "Get off", icon: "🔔", step }])
    .map((mark_) => ({ ...mark_, lat: mark_.at[0], lon: mark_.at[1] }));
  const showStop = (mark_) => {
    panel.replaceChildren(el("strong", { textContent: `${mark_.icon} ${mark_.name}` }),
      el("small", { textContent: tidy(mark_.name === "Get off" ? mark_.step.destination : mark_.step.origin) }));
    panel.hidden = false;
    panel.dataset.showing = "spot";
  };

  // Which leg you are on, what to do now, and a nudge before your stop.
  const rideOn = () => {
    const legs = journey.steps.filter((step) => step.path.length > 1);
    const nearest = legs.map((step) => ({ step, ...onRoute(step.path, me.at) })).sort((a, b) => a.off - b.off)[0];
    if (!nearest) return;
    let { step } = nearest;
    const left = nearest.total - nearest.along;
    // at the end of a walk, the thing to do is the ride that follows
    if (step.mode === "WALK" && left < 40) step = legs[legs.indexOf(step) + 1] ?? step;
    const [mark, word] = RIDE[step.mode] ?? ["🚆", "Ride"];
    arrowSign.textContent = mark;
    if (step.mode === "WALK") {
      headline.textContent = `Walk to ${tidy(step.destination)}`;
      detail.textContent = `${far(left)} to go`;
    } else {
      const aboard = nearest.step === step && nearest.along > 150 && nearest.off < 60;
      headline.textContent = aboard ? `Get off at ${tidy(step.destination)}` : `Take ${step.line ?? word} at ${step.depart}`;
      detail.textContent = aboard ? `${far(left)} left on the ${step.line ?? word}` : `Get on at ${tidy(step.origin)}`;
      if (aboard && left < 350 && !step.warned) {
        step.warned = true;
        notify("🔔", "Your stop is next", `Get off at ${tidy(step.destination)}`);
        say(`Your stop is coming up. Get off at ${tidy(step.destination)}.`);
        navigator.vibrate?.([200, 100, 200, 100, 200]);
      }
    }
    eta.textContent = `${journey.arrive}`;
    rest.textContent = `arrive at ${place.name}`;
    togo.textContent = `${far(gap(me.at, goal))} away`;
  };

  const getRoute = async () => {
    me.asked = Date.now();
    if (riding) {
      me.points = journey.steps.flatMap((step) => step.path);
      if (me.points.length < 2) me.points = null;
      me.marks = [];
      draw();
      me.map?.places(stopPins(), showStop, "sights");
      return update();
    }
    try {
      const { walk } = await api("POST", driving ? "/api/drive" : "/api/walk", { start: me.at, end: goal });
      if (!walk || walker !== me) return;
      me.points = walk.points;
      me.far ??= walk.metres;
      me.pace = walk.metres ? walk.minutes / walk.metres : 0.013;
      me.marks = walk.points.map((_, i) => onRoute(walk.points.slice(0, i + 1), walk.points[i]).total);
      me.turns = walk.turns.map((turn) => ({ ...turn, along: onRoute(walk.points, turn.at).along }));
    } catch {
      status(`No ${driving ? "driving" : "walking"} route right now. The line points straight there.`);
    }
    if (walker !== me) return;
    draw();
    update();
    if (mode === "walk" && me.points && !me.sights) {
      me.sights = true;
      showSights();
    }
  };

  const arrive = () => {
    me.arrived = true;
    // only say how far you walked if you set out from some way off
    box.append(arrivalCard(place, mode === "walk" && me.far > 100 ? far(me.far) : ""));
    // the camera and compass are done with
    removeEventListener("deviceorientation", me.compass);
    me.stream?.getTracks().forEach((track) => track.stop());
    sound("stamp");
    sound("fanfare");
    confetti();
    navigator.vibrate?.([120, 60, 120]);
    say(`You have arrived at ${place.name}.`);
  };

  const update = () => {
    if (!me.at || walker !== me) return;
    if (gap(me.at, goal) < near.there) return me.arrived || arrive();
    if (me.arrived) return;
    if (riding) return rideOn();
    // the first turn still ahead of where you are on the line
    const here = me.points && onRoute(me.points, me.at);
    const turn = here && me.turns.find((t) => t.along > here.along + 3);
    const toTurn = turn && turn.along - here.along;
    const left = here ? here.total - here.along : gap(me.at, goal);
    if (turn && !turn.street) nameStreets();
    arrowSign.textContent = turn ? ARROWS[turn.direction] : "⬆️";
    headline.textContent = !turn ? "Keep going" : toTurn < near.now ? `${TURNS[turn.direction].slice(3)} now` : `In ${far(toTurn)}`;
    detail.textContent = turn ? turnText(turn) : `${place.name} is ahead`;
    const minutes = Math.max(1, Math.round(left * (me.pace ?? 0.013)));
    eta.textContent = `${minutes} min`;
    const clock = new Date(Date.now() + minutes * 60000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    rest.textContent = `arrive ${clock} · ${place.name}`;
    togo.textContent = `${far(left)} to go`;
    // the little walker moves along as you do
    if (me.far) box.style.setProperty("--done", Math.max(0, Math.min(1, 1 - left / me.far)));
    // small moments along the way, each announced once
    const passing = me.nearby?.find((spot) => !spot.told && gap(me.at, [spot.lat, spot.lon]) < 45);
    if (passing) {
      passing.told = true;
      notify("👀", passing.name, "You are passing it now. Tap to see more.", () => showSpot(passing));
    } else if (me.far > 300 && left < me.far / 2 && !me.half) {
      me.half = true;
      notify("🎉", "Halfway there", `${far(left)} to go`);
    } else if (me.far > 300 && left < 120 && !me.nearly) {
      me.nearly = true;
      notify("📍", "Almost there", `${place.name} is just ahead`);
    }
    // each turn is spoken once on the way up and once at the corner
    if (turn && toTurn < near.now && !turn.said) {
      turn.said = turn.warned = true;
      say(`${turnText(turn)} now.`);
      navigator.vibrate?.(80);
    } else if (turn && toTurn < near.warn && !turn.warned) {
      turn.warned = true;
      say(`In ${spoken(toTurn)}, ${TURNS[turn.direction].slice(3).toLowerCase()}${turn.street ? ` onto ${turn.street}` : ""}.`);
    }
    point();
  };

  const locate = () => {
    me.watch = navigator.geolocation.watchPosition((position) => {
      const first = !me.at;
      me.at = [position.coords.latitude, position.coords.longitude];
      me.map?.me(me.at, me.heading);
      const vague = roughly(position.coords.accuracy);
      if (vague && !me.toldRough) {
        me.toldRough = true;
        status(vague);
      }
      if (first) getRoute();
      else {
        follow();
        // strayed well off the route: ask again, not more than twice a minute
        const off = !riding && me.points && onRoute(me.points, me.at).off > near.off;
        if (off && Date.now() - me.asked > near.again) getRoute();
      }
      update();
    }, () => { headline.textContent = "Allow location to walk with you."; }, { enableHighAccuracy: true, maximumAge: 2000 });
  };

  me.compass = (event) => {
    const heading = event.webkitCompassHeading ?? (event.absolute && event.alpha != null ? 360 - event.alpha : null);
    if (heading == null) return;
    me.heading = heading;
    point();
    if (me.at) me.map?.me(me.at, heading);
    // turn the map only for a real change, a few times a second at most
    const turned = Math.abs(((heading - me.turned + 540) % 360) - 180);
    if (turned > 6 && Date.now() - (me.spun ?? 0) > 250) {
      me.turned = heading;
      me.spun = Date.now();
      follow(250);
    }
  };
  Promise.resolve(compass).then((granted) => {
    if (walker !== me) return;
    if (granted === "denied") status("Allow motion access so the map can turn with you.");
    addEventListener("deviceorientation", me.compass);
  });

  lens.onclick = async () => {
    if (box.classList.toggle("lens")) {
      lens.rename("Map");
      panel.hidden = true;
      try {
        me.stream ??= await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        video.srcObject = me.stream;
      } catch {
        status("Camera not available. The arrow still works.");
      }
    } else {
      lens.rename("Camera");
      me.map?.resize();
      follow();
    }
  };

  try {
    me.map = await glMap(canvas, goal, dragged);
  } catch (error) {
    console.warn("Using the flat map:", error.message);
    if (walker === me && window.L) {
      canvas.replaceChildren();
      me.map = flatMap(canvas, goal, dragged);
    }
  }
  if (walker !== me) return me.map?.remove();
  canvas.dataset.kind = me.map?.turns ? "turning" : "flat";
  style.hidden = !me.map?.turns;
  locate();
}
