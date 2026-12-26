"use strict";
// Magic Lens: names and photos float over the camera, towards the places around you.
// It works from your location and the compass. The camera picture is never read or sent.

const LENS_REACH = 600; // metres
const VIEW = 60; // degrees of the world a phone camera roughly shows across
let lensView = null;

function closeLens() {
  if (!lensView) return;
  removeEventListener("deviceorientation", lensView.compass);
  lensView.stream?.getTracks().forEach((track) => track.stop());
  lensView.box.remove();
  window.speechSynthesis?.cancel();
  lensView = null;
}

// -180 to 180: how far to turn from where you face
const turnTo = (bearingTo, heading) => ((bearingTo - heading + 540) % 360) - 180;

// The opening lines of the place's English Wikipedia article, if OpenStreetMap links it to one.
async function story(place) {
  let title = place.tags.wikipedia?.startsWith("en:") ? place.tags.wikipedia.slice(3) : null;
  if (!title && place.wikidata) {
    const reply = await (await fetch(`https://www.wikidata.org/w/api.php?${new URLSearchParams({ action: "wbgetentities", ids: place.wikidata,
      props: "sitelinks", sitefilter: "enwiki", format: "json", origin: "*" })}`)).json();
    title = reply.entities?.[place.wikidata]?.sitelinks?.enwiki?.title;
  }
  if (!title) return null;
  const response = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`);
  if (!response.ok) return null;
  const page = await response.json();
  return page.extract ? { text: page.extract, source: page.content_urls?.desktop?.page } : null;
}

async function openStory(view, place) {
  sound("whoosh"); // inside the tap, so the voice is allowed
  window.speechSynthesis?.cancel();
  const words = el("p", { textContent: "Finding its story…" });
  const credit = el("small");
  const walk = el("button", { textContent: "🚶 Walk there" });
  walk.onclick = () => { closeLens(); walkWith(place); };
  const hush = el("button", { className: "ghost", textContent: "Close" });
  hush.onclick = () => { view.card.hidden = true; window.speechSynthesis?.cancel(); };
  const photo = cover(place, place.name);
  view.card.replaceChildren(photo, el("div", { className: "lens-story" },
    el("strong", { textContent: place.name }), el("small", { textContent: `${far(place.away)} from you` }), words, credit, walk, hush));
  view.card.hidden = false;
  view.told = place.place_id;

  const found = await story(place).catch(() => null);
  if (lensView !== view || view.card.hidden || view.told !== place.place_id) return;
  if (!found) {
    words.textContent = "No story written about this one yet.";
    return;
  }
  words.textContent = found.text;
  credit.replaceChildren("From ", link(found.source, "Wikipedia"), ", CC BY-SA 4.0");
  // the first two sentences are enough to hear while standing on a pavement
  say(found.text.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, 2).join(" "));
}

// Put each label where its place is, and point to whatever is off to the sides.
function drawLens(view) {
  if (view.heading == null) return;
  const seen = [];
  const beside = { left: null, right: null };
  for (const place of view.places) {
    const off = turnTo(place.bearing, view.heading);
    if (Math.abs(off) <= VIEW / 2 && seen.length < 4) seen.push([place, off]);
    else {
      place.label.hidden = true;
      if (Math.abs(off) > VIEW / 2) {
        const side = off < 0 ? "left" : "right";
        if (!beside[side] || Math.abs(off) < beside[side][1]) beside[side] = [place, Math.abs(off)];
      }
    }
  }
  // farther places sit higher, and each has its own row so none cover another
  seen.sort((a, b) => b[0].away - a[0].away).forEach(([place, off], row) => {
    place.label.hidden = false;
    // held in from the edges, so a label is never cut in half
    place.label.style.left = `${Math.max(34, Math.min(66, 50 + (off / VIEW) * 100))}%`;
    place.label.style.top = `${18 + row * 15}%`;
  });
  for (const side of ["left", "right"]) {
    const node = view[side];
    node.hidden = !beside[side];
    if (!beside[side]) continue;
    const [place] = beside[side];
    node.textContent = side === "left" ? `‹ ${place.name}` : `${place.name} ›`;
    node.onclick = () => openStory(view, place);
  }
  view.note.textContent = seen.length ? "Tap a place to hear its story" : "Turn slowly to look around";
}

// Without a compass the places are listed, nearest first.
function listLens(view) {
  view.box.classList.add("listing");
  view.note.textContent = "No compass here, so this is the list of what is around you";
  view.stage.replaceChildren(...view.places.map((place) => {
    place.label.hidden = false;
    place.label.removeAttribute("style");
    return place.label;
  }));
}

async function openLens() {
  closeLens();
  sound("whoosh");
  // iPhones ask for the compass, and only from a tap
  const compass = window.DeviceOrientationEvent?.requestPermission?.().catch(() => "denied");
  const video = el("video", { autoplay: true, muted: true, playsInline: true });
  const stage = el("div", { className: "lens-stage" });
  const note = el("p", { className: "lens-note", textContent: "Finding you…" });
  const left = el("button", { className: "lens-side left", hidden: true });
  const right = el("button", { className: "lens-side right", hidden: true });
  const card = el("div", { className: "lens-card", hidden: true });
  const end = el("button", { className: "lens-end", ariaLabel: "Close the lens" }, icon("close"));
  const box = el("div", { id: "lens" }, video, stage, left, right, note, end, card);
  document.body.append(box);
  const view = { box, stage, note, left, right, card, places: [], heading: null };
  lensView = view;
  end.onclick = closeLens;

  view.compass = (event) => {
    const reading = event.webkitCompassHeading ?? (event.absolute && event.alpha != null ? 360 - event.alpha : null);
    if (reading == null) return;
    // ease towards the reading, or the labels shake
    view.heading = view.heading == null ? reading : (view.heading + turnTo(reading, view.heading) * 0.2 + 360) % 360;
    if (view.places.length) drawLens(view);
  };
  Promise.resolve(compass).then((granted) => {
    if (lensView !== view) return;
    if (granted === "denied") status("Allow motion access so the lens can tell which way you face.");
    addEventListener("deviceorientation", view.compass);
  });
  navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment" }, audio: false }).then((stream) => {
    if (lensView !== view) return stream.getTracks().forEach((track) => track.stop());
    view.stream = stream;
    video.srcObject = stream;
  }).catch(() => status("Camera not available. The labels still work."));

  let at, elements;
  try {
    at = await here();
    note.textContent = "Looking around you…";
    elements = await overpass(SIGHTS, at, LENS_REACH);
  } catch (error) {
    note.textContent = /location|browser/i.test(error.message) ? error.message : "The free map search is not answering. Close and try again.";
    return;
  }
  if (lensView !== view) return;
  const places = elements.map((item) => {
    const tags = item.tags ?? {};
    const lat = item.lat ?? item.center?.lat, lon = item.lon ?? item.center?.lon;
    return { tags, lat, lon, name: tags["name:en"] ?? tags.name, wikidata: tags.wikidata, place_id: `${item.type[0].toUpperCase()}${item.id}`,
      away: metres(at, lat, lon), bearing: bearing(at, [lat, lon]) };
  }).filter((place) => place.name && place.away > 15).sort((a, b) => a.away - b.away).slice(0, 24);
  if (!places.length) {
    note.textContent = "Nothing with a story within 600 m of here.";
    return;
  }
  for (const place of places) {
    place.label = el("button", { className: "lens-label", hidden: true },
      cover(place, place.name), el("span", {}, el("strong", { textContent: place.name }), el("small", { textContent: far(place.away) })));
    place.label.onclick = () => openStory(view, place);
    stage.append(place.label);
  }
  view.places = places;
  sound("ding");
  drawLens(view);
  setTimeout(() => { if (lensView === view && view.heading == null) listLens(view); }, 2500);
}
