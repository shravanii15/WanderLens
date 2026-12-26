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

async function walkWith(place) {
  endWalk();
  sound("whoosh"); // inside the tap, so later chimes are allowed
  const goal = [place.lat, place.lon];
  const headline = el("strong", { textContent: "Finding you…" });
  const detail = el("small", { textContent: `To ${place.name}` });
  const lens = el("button", { textContent: "📷 Camera" });
  const stop = el("button", { textContent: "End" });
  const video = el("video", { autoplay: true, muted: true, playsInline: true });
  const arrow = el("div", { className: "walk-arrow", textContent: "➤" });
  const canvas = el("div", { className: "walk-map" });
  const box = el("div", { id: "walk" }, canvas, video, arrow,
    el("div", { className: "walk-bar" }, headline, detail, el("div", {}, lens, stop)));
  document.body.append(box);
  const me = { box, goal, place, points: null, turns: [], at: null, heading: null, asked: 0, arrived: false };
  walker = me;
  stop.onclick = endWalk;

  if (window.L) {
    me.map = L.map(canvas, { zoomControl: false }).setView(goal, 16);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(me.map);
    L.marker(goal, { icon: L.divIcon({ className: "walk-goal", html: "📍", iconSize: [34, 34], iconAnchor: [17, 32] }) }).addTo(me.map);
    me.dot = L.marker(goal, { icon: L.divIcon({ className: "walk-dot", iconSize: [22, 22] }) });
  }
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

  const getRoute = async () => {
    me.asked = Date.now();
    try {
      const { walk } = await api("POST", "/api/walk", { start: me.at, end: goal });
      if (!walk || walker !== me) return;
      me.points = walk.points;
      me.far ??= walk.metres;
      me.marks = walk.points.map((_, i) => onRoute(walk.points.slice(0, i + 1), walk.points[i]).total);
      me.turns = walk.turns.map((turn) => ({ ...turn, along: onRoute(walk.points, turn.at).along }));
    } catch {
      detail.textContent = "No walking route right now. The line points straight there.";
    }
    if (walker !== me || !me.map) return;
    me.line?.remove();
    me.line = L.polyline(me.points ?? [me.at, goal], { className: "walk-route", weight: 7, color: "#c0533a", dashArray: me.points ? null : "4 10" }).addTo(me.map);
    me.map.fitBounds([me.at, goal], { padding: [50, 90], maxZoom: 17 });
    update();
  };

  const arrive = () => {
    me.arrived = true;
    // only say how far you walked if you set out from some way off
    box.append(arrivalCard(place, me.far > 100 ? far(me.far) : ""));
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
    if (gap(me.at, goal) < 30) return me.arrived || arrive();
    if (me.arrived) return;
    // the first turn still ahead of where you are on the line
    const here = me.points && onRoute(me.points, me.at);
    const turn = here && me.turns.find((t) => t.along > here.along + 3);
    const toTurn = turn && turn.along - here.along;
    const left = here ? here.total - here.along : gap(me.at, goal);
    headline.textContent = !turn ? "⬆️ Keep going" : toTurn < 20 ? `${TURNS[turn.direction]} now`
      : `${TURNS[turn.direction]} in ${far(toTurn)}`;
    detail.textContent = `${far(left)} to ${place.name}`;
    point();
  };

  me.watch = navigator.geolocation.watchPosition((position) => {
    const first = !me.at;
    me.at = [position.coords.latitude, position.coords.longitude];
    if (position.coords.heading != null && me.heading == null) me.heading = position.coords.heading;
    me.dot?.setLatLng(me.at).addTo(me.map);
    if (first) getRoute();
    else {
      me.map?.panTo(me.at);
      // strayed well off the route: ask again, not more than twice a minute
      const off = me.points && onRoute(me.points, me.at).off > 70;
      if (off && Date.now() - me.asked > 30000) getRoute();
    }
    update();
  }, () => { headline.textContent = "Allow location to walk with you."; }, { enableHighAccuracy: true, maximumAge: 2000 });

  me.compass = (event) => {
    const heading = event.webkitCompassHeading ?? (event.absolute && event.alpha != null ? 360 - event.alpha : null);
    if (heading == null) return;
    me.heading = heading;
    point();
  };

  lens.onclick = async () => {
    if (box.classList.toggle("lens")) {
      lens.textContent = "🗺️ Map";
      // iPhones ask for the compass, and only from a tap
      const granted = await window.DeviceOrientationEvent?.requestPermission?.().catch(() => "denied");
      if (granted === "denied") detail.textContent = "Allow motion access so the arrow can turn.";
      addEventListener("deviceorientation", me.compass);
      try {
        me.stream ??= await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        video.srcObject = me.stream;
      } catch {
        status("Camera not available. The arrow still works.");
      }
    } else {
      lens.textContent = "📷 Camera";
      me.map?.invalidateSize();
    }
  };
}
