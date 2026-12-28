"use strict";
// Live map: the same map, with no destination. It moves with you and shows what is around.
// It runs only while open, and only with location allowed. Your position is not stored.

const WATCH_KINDS = [
  ...ALONG,
  ["👮", "Police", '["amenity"="police"]'],
  ["🏥", "Hospital", '["amenity"~"^(hospital|clinic)$"]'],
];

async function liveMap() {
  endWalk();
  sound("whoosh");
  // iPhones ask for the compass, and only from a tap
  const compass = window.DeviceOrientationEvent?.requestPermission?.().catch(() => "denied");
  const headline = el("strong", { textContent: "Finding you…" });
  const detail = el("small", { textContent: "Allow location to begin" });
  const canvas = el("div", { className: "walk-map" });
  const stop = el("button", { className: "walk-end", ariaLabel: "Close the live map" }, icon("close"));
  const back = el("button", { className: "walk-back", textContent: "◎ Back to me", hidden: true });
  const panel = el("div", { className: "walk-panel", hidden: true });
  const safety = el("button", { className: "around-safety", textContent: "🛟 Safety" });
  const send = el("button", { className: "around-safety", textContent: "📍 Share where I am" });
  const chips = WATCH_KINDS.map(([mark, label]) => el("button", { className: "around-chip", textContent: `${mark} ${label}` }));
  const box = el("div", { id: "walk" }, canvas,
    el("div", { className: "walk-top" }, el("span", { className: "walk-sign", textContent: "🧭" }), el("div", {}, headline, detail)),
    el("div", { className: "walk-bar" }, back, el("div", { className: "around-row" }, ...chips), panel,
      el("div", { className: "around-row" }, safety, send, stop)));
  box.dataset.mode = "around";
  document.body.append(box);
  const me = { box, at: null, heading: null, following: true, spun: 0, wanted: "", asked: null };
  walker = me;
  stop.onclick = endWalk;
  safety.onclick = () => { endWalk(); openSafety(); };
  send.onclick = () => busy(send, shareWhereIAm);
  navigator.wakeLock?.request("screen").then((lock) => { me.lock = lock; }).catch(() => {});

  const follow = (time) => { if (me.following && me.at) me.map?.follow(me.at, me.heading ?? 0, time); };
  const dragged = () => { me.following = false; back.hidden = false; };
  back.onclick = () => { me.following = true; back.hidden = true; follow(); };

  const showOne = (spot) => {
    const go = el("button", { textContent: "Walk there" });
    go.onclick = () => walkWith({ name: spot.name, lat: spot.lat, lon: spot.lon, place_id: spot.id });
    const close = el("button", { className: "ghost", textContent: "Close" });
    close.onclick = () => { panel.hidden = true; };
    panel.replaceChildren(el("strong", { textContent: `${spot.icon} ${spot.name}` }),
      el("small", {}, `${far(metres(me.at, spot.lat, spot.lon))} from you${spot.hours ? ` · ${spot.hours}` : ""} · `, link(spot.source, "source")),
      go, close);
    panel.hidden = false;
  };

  // one kind of place at a time, looked up again once you have moved on
  const lookUp = async () => {
    const kind = WATCH_KINDS.find(([, label]) => label === me.wanted);
    if (!kind || !me.at || !me.map) return;
    const [mark, label, filter] = kind;
    me.asked = me.at;
    let found;
    try {
      found = await overpass(filter, me.at, label === "Police" || label === "Hospital" ? 3000 : 500);
    } catch {
      return status("The free map search is not answering. Try again in a moment.");
    }
    if (walker !== me || me.wanted !== label) return;
    const spots = found.map((item) => {
      const tags = item.tags ?? {};
      return { name: tags["name:en"] ?? tags.name ?? label, lat: item.lat ?? item.center?.lat, lon: item.lon ?? item.center?.lon,
        hours: tags.opening_hours, id: `${item.type[0].toUpperCase()}${item.id}`, icon: label === "Food" ? foodIcon(tags) : mark,
        source: `https://www.openstreetmap.org/${item.type}/${item.id}` };
    }).sort((a, b) => metres(me.at, a.lat, a.lon) - metres(me.at, b.lat, b.lon)).slice(0, 12);
    me.map.places(spots, showOne);
    if (!spots.length) status(`No ${label.toLowerCase()} mapped close by.`);
    else showOne(spots[0]); // the nearest, without having to hunt for it
  };
  chips.forEach((chip, n) => {
    chip.onclick = () => {
      me.wanted = me.wanted === WATCH_KINDS[n][1] ? "" : WATCH_KINDS[n][1];
      for (const other of chips) other.classList.toggle("on", other === chip && !!me.wanted);
      me.map?.places([], showOne);
      panel.hidden = true;
      lookUp();
    };
  });

  let vague = ""; // set while the phone only knows roughly where you are
  const describe = () => {
    const street = me.map?.streetAt(me.at);
    if (street) headline.textContent = street;
    else if (headline.textContent === "Finding you…") headline.textContent = "You are here";
    detail.textContent = vague || "Moving with you. Keep the screen on.";
  };

  const moved = async (position) => {
    if (walker !== me) return;
    const first = !me.at;
    me.at = [position.coords.latitude, position.coords.longitude];
    vague = roughly(position.coords.accuracy);
    if (first) {
      try {
        me.map = await glMap(canvas, me.at, dragged);
      } catch {
        if (walker !== me || !window.L) return;
        canvas.replaceChildren();
        me.map = flatMap(canvas, me.at, dragged);
      }
      if (walker !== me) return me.map.remove();
      setTimeout(describe, 2500); // street names arrive with the map tiles
    }
    me.map?.me(me.at, me.heading);
    follow(first ? 0 : 600);
    describe();
    if (me.asked && metres(me.at, ...me.asked) > 250) lookUp();
  };
  me.watch = navigator.geolocation.watchPosition(moved,
    () => { headline.textContent = "Location is off"; detail.textContent = "Allow it in Settings to see the live map."; },
    { enableHighAccuracy: true, maximumAge: 2000 });

  me.compass = (event) => {
    const heading = event.webkitCompassHeading ?? (event.absolute && event.alpha != null ? 360 - event.alpha : null);
    if (heading == null || !me.at) return;
    const turned = Math.abs(((heading - (me.heading ?? 0) + 540) % 360) - 180);
    if (turned < 6 || Date.now() - me.spun < 250) return;
    me.heading = heading;
    me.spun = Date.now();
    me.map?.me(me.at, heading);
    follow(250);
  };
  Promise.resolve(compass).then((granted) => { if (walker === me && granted !== "denied") addEventListener("deviceorientation", me.compass); });
}

for (const node of document.querySelectorAll(".live-map")) node.onclick = liveMap;
