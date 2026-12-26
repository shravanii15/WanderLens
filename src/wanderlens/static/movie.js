"use strict";
// Trip Movie: one day of your plan as a short upright video, made entirely on the phone.
// Photos keep their credit, and a stamp appears only on places you actually stamped.

const FILM = { w: 720, h: 1280, title: 2.6, stop: 2.6, route: 4, end: 2.6 };

// Your own photos stay on this phone, one for each stop on each date.
function photoStore(mode, run) {
  return new Promise((done, failed) => {
    const open = indexedDB.open("wanderlens-photos", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("photos");
    open.onerror = () => failed(open.error);
    open.onsuccess = () => {
      const request = run(open.result.transaction("photos", mode).objectStore("photos"));
      request.onsuccess = () => done(request.result);
      request.onerror = () => failed(request.error);
    };
  });
}

// kept as plain bytes: Safari's private browsing will not store a Blob
const myPhoto = async (key) => {
  const bytes = await photoStore("readonly", (store) => store.get(key)).catch(() => null);
  return bytes ? new Blob([bytes], { type: "image/jpeg" }) : null;
};

// shrunk first, so a trip's worth of pictures does not fill the phone
async function keepPhoto(key, file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = el("canvas", { width: image.width * scale, height: image.height * scale });
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.82));
  const bytes = await blob.arrayBuffer();
  await photoStore("readwrite", (store) => store.put(bytes, key));
  return blob;
}

// a button that opens the camera or the photo library
function photoInput(key, text, done) {
  const input = el("input", { type: "file", accept: "image/*", hidden: true });
  const label = el("label", { className: "add-photo" }, el("span", { textContent: text }), input);
  input.onchange = async () => {
    if (!input.files[0]) return;
    try {
      const blob = await keepPhoto(key, input.files[0]);
      label.firstChild.textContent = "✓ Added. Change";
      done?.(blob);
    } catch {
      status("Could not keep that photo.");
    }
  };
  return label;
}

const loadPhoto = async (place, key) => {
  const own = await myPhoto(key);
  const found = own ? { url: URL.createObjectURL(own), credit: "Your photo" }
    : place.photo ?? (place.wikidata ? await fetchPhoto(place.wikidata).catch(() => null) : null);
  if (!found) return null;
  return new Promise((done) => {
    const image = Object.assign(new Image(), { crossOrigin: "anonymous", onload: () => done({ image, credit: found.credit }), onerror: () => done(null) });
    image.src = found.url;
  });
};

const ease = (x) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

function sunset(pen) {
  const fill = pen.createLinearGradient(0, 0, FILM.w, FILM.h);
  fill.addColorStop(0, "#2b1b4d");
  fill.addColorStop(0.55, "#8a3f7c");
  fill.addColorStop(1, "#f08a5d");
  pen.fillStyle = fill;
  pen.fillRect(0, 0, FILM.w, FILM.h);
}

// text in the middle, broken into lines that fit
function words(pen, text, y, size, { weight = 700, serif = false, width = 620 } = {}) {
  pen.font = `${weight} ${size}px ${serif ? "Georgia, serif" : "Jakarta, system-ui, sans-serif"}`;
  pen.textAlign = "center";
  pen.fillStyle = "#fff";
  const lines = [""];
  for (const word of text.split(" ")) {
    const next = `${lines.at(-1)} ${word}`.trim();
    if (pen.measureText(next).width > width && lines.at(-1)) lines.push(word);
    else lines[lines.length - 1] = next;
  }
  lines.forEach((line, i) => pen.fillText(line, FILM.w / 2, y + i * size * 1.15));
}

// an inked circle that drops onto the picture
function inkStamp(pen, t) {
  const drop = ease(t * 2.5);
  pen.save();
  pen.translate(540, 830);
  pen.rotate(-0.22);
  pen.scale(2.4 - 1.4 * drop, 2.4 - 1.4 * drop);
  pen.globalAlpha = drop;
  pen.fillStyle = "rgba(251,246,238,.92)";
  pen.strokeStyle = "#a8432a";
  pen.lineWidth = 8;
  pen.beginPath();
  pen.arc(0, 0, 105, 0, 7);
  pen.fill();
  pen.stroke();
  pen.fillStyle = "#a8432a";
  pen.textAlign = "center";
  pen.font = "700 34px ui-monospace, Menlo, monospace";
  pen.fillText("BEEN", 0, -6);
  pen.fillText("HERE ✓", 0, 36);
  pen.restore();
}

function stopScene(pen, stop, n, total, t) {
  sunset(pen);
  if (stop.photo) {
    const { image } = stop.photo;
    // fill the frame and drift in slowly
    const scale = Math.max(FILM.w / image.width, FILM.h / image.height) * (1 + 0.12 * t);
    const w = image.width * scale, h = image.height * scale;
    pen.drawImage(image, (FILM.w - w) / 2, (FILM.h - h) / 2, w, h);
  } else {
    pen.font = "220px system-ui";
    pen.textAlign = "center";
    pen.fillText(stop.icon, FILM.w / 2, 560);
  }
  const shade = pen.createLinearGradient(0, 700, 0, FILM.h);
  shade.addColorStop(0, "rgba(30,14,22,0)");
  shade.addColorStop(1, "rgba(30,14,22,.92)");
  pen.fillStyle = shade;
  pen.fillRect(0, 700, FILM.w, FILM.h - 700);
  const rise = 40 * (1 - ease(t * 3));
  words(pen, `${n + 1} of ${total}${stop.time ? ` · ${stop.time}` : ""}`, 1020 + rise, 30, { weight: 600 });
  words(pen, stop.name, 1090 + rise, 60, { serif: true });
  if (stop.photo) words(pen, stop.photo.credit, 1262, 17, { weight: 500, width: 700 });
  if (stop.stamped) inkStamp(pen, t);
}

// the day's stops as dots, joined one after another
function routeScene(pen, stops, t) {
  sunset(pen);
  words(pen, "Your day, stop by stop", 170, 52, { serif: true });
  const xs = stops.map((s) => s.lon * Math.cos((s.lat * Math.PI) / 180)), ys = stops.map((s) => -s.lat);
  const scale = Math.min(520 / (Math.max(...xs) - Math.min(...xs) || 1), 700 / (Math.max(...ys) - Math.min(...ys) || 1));
  const at = stops.map((_, i) => [FILM.w / 2 + (xs[i] - (Math.max(...xs) + Math.min(...xs)) / 2) * scale,
    660 + (ys[i] - (Math.max(...ys) + Math.min(...ys)) / 2) * scale]);
  const reached = ease(t * 1.25) * (stops.length - 1);
  pen.lineCap = pen.lineJoin = "round";
  pen.strokeStyle = "#ffd9a8";
  pen.lineWidth = 12;
  pen.beginPath();
  pen.moveTo(...at[0]);
  for (let i = 1; i < at.length && i - 1 < reached; i++) {
    const share = Math.min(1, reached - (i - 1));
    pen.lineTo(at[i - 1][0] + (at[i][0] - at[i - 1][0]) * share, at[i - 1][1] + (at[i][1] - at[i - 1][1]) * share);
  }
  pen.stroke();
  at.forEach(([x, y], i) => {
    if (i > reached + 0.02) return;
    pen.fillStyle = "#fff";
    pen.beginPath();
    pen.arc(x, y, 26, 0, 7);
    pen.fill();
    pen.fillStyle = "#54295a";
    pen.font = "800 28px system-ui";
    pen.textAlign = "center";
    pen.fillText(i + 1, x, y + 10);
  });
}

// Draw the movie as it stands at this many seconds in.
function frame(pen, film, at) {
  let t = at;
  if (t < FILM.title) {
    sunset(pen);
    const rise = 60 * (1 - ease(t * 1.4));
    words(pen, "✨", 420 + rise, 90);
    words(pen, film.city, 600 + rise, 100, { serif: true });
    words(pen, `Day ${film.number} · ${film.date}`, 800 + rise, 36, { weight: 600 });
    return;
  }
  t -= FILM.title;
  const n = Math.floor(t / FILM.stop);
  if (n < film.stops.length) return stopScene(pen, film.stops[n], n, film.stops.length, t / FILM.stop - n);
  t -= film.stops.length * FILM.stop;
  if (film.stops.length > 1) {
    if (t < FILM.route) return routeScene(pen, film.stops, t / FILM.route);
    t -= FILM.route;
  }
  sunset(pen);
  words(pen, `${film.stops.length} ${film.stops.length === 1 ? "place" : "places"}`, 520, 110, { serif: true });
  const got = film.stops.filter((s) => s.stamped).length;
  if (got) words(pen, `${got} stamped`, 640, 44);
  words(pen, "Made with WanderLens", 1080, 34, { weight: 600 });
  words(pen, "wanderlens-nyco.onrender.com", 1130, 26, { weight: 500 });
}

const filmLength = (film) => FILM.title + film.stops.length * FILM.stop + (film.stops.length > 1 ? FILM.route : 0) + FILM.end;

// A gentle tune of our own, so there is no one else's music in your video.
function tune(context, outputs, seconds) {
  const chords = [[262, 330, 392, 494], [220, 262, 330, 392], [175, 220, 262, 330], [196, 247, 294, 392]];
  const notes = [];
  for (let i = 0; i * 0.32 < seconds; i++) {
    const osc = context.createOscillator(), gain = context.createGain();
    const at = context.currentTime + i * 0.32;
    osc.type = "triangle";
    osc.frequency.value = chords[Math.floor(i / 8) % chords.length][i % 4] * (i % 8 > 3 ? 2 : 1);
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(0.14, at + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
    osc.connect(gain);
    outputs.forEach((out) => gain.connect(out));
    osc.start(at);
    osc.stop(at + 0.65);
    notes.push(osc);
  }
  return () => notes.forEach((osc) => { try { osc.stop(); } catch { /* already over */ } });
}

async function filmOf(d) {
  const day = state.plan.days[d];
  const got = stamps();
  const stops = await Promise.all(day.stops.map(async (s) => ({
    name: s.place.name, time: s.arrive, lat: s.place.lat, lon: s.place.lon, icon: EMOJI[s.place.category] ?? "📍",
    stamped: got.has(`${day.date}|${s.place.place_id}`), photo: await loadPhoto(s.place, `${day.date}|${s.place.place_id}`),
  })));
  return { city: state.trip?.city || $("city").value || "My city", number: d + 1, date: dayName(day.date, "short"), stops };
}

// First the chance to put yourself in it, then the filming.
function makeMovie(d = 0) {
  const day = state.plan?.days[d];
  if (!day?.stops.length) return status("Make a plan first: your movie is one of its days.");
  const results = openSheet("Your trip movie");
  const rows = day.stops.map((s) => {
    const key = `${day.date}|${s.place.place_id}`;
    const face = el("i", { textContent: EMOJI[s.place.category] ?? "📍" });
    const show = (blob) => {
      face.textContent = "";
      face.style.backgroundImage = `url("${URL.createObjectURL(blob)}")`;
    };
    myPhoto(key).then((blob) => blob && show(blob));
    return el("li", {}, face, el("strong", { textContent: s.place.name }), photoInput(key, "＋ My photo", show));
  });
  const go = el("button", { textContent: "🎬 Film my day" });
  go.onclick = () => filmDay(d);
  results.replaceChildren(el("p", { className: "hint", textContent: "Add your own photos, or keep ours. Yours never leave this phone." }),
    el("ul", { className: "shots" }, ...rows), go);
}

async function filmDay(d) {
  sound("whoosh"); // inside the tap, so the music may play
  const results = openSheet("Your trip movie");
  const canvas = el("canvas", { width: FILM.w, height: FILM.h, className: "movie" });
  const note = el("p", { className: "hint", textContent: "Collecting your photos…" });
  results.replaceChildren(canvas, note);
  const pen = canvas.getContext("2d");
  sunset(pen);
  const film = await filmOf(d);
  if (!canvas.isConnected) return;
  const length = filmLength(film);

  // record what is drawn, with the tune, where the phone allows it
  let recorder, stopTune = () => {};
  const parts = [];
  try {
    const speakers = audio ?? new (window.AudioContext || window.webkitAudioContext)();
    const tape = speakers.createMediaStreamDestination();
    const stream = canvas.captureStream(30);
    tape.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    const type = ["video/mp4", "video/webm"].find((kind) => MediaRecorder.isTypeSupported(kind));
    recorder = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 4_000_000 } : {});
    recorder.ondataavailable = (event) => event.data.size && parts.push(event.data);
    stopTune = tune(speakers, muted ? [tape] : [tape, speakers.destination], length);
    recorder.start();
  } catch {
    recorder = null;
  }
  note.textContent = recorder ? "Filming… keep this open." : "This phone can play the movie but not save it. Use screen recording to keep it.";

  const began = performance.now();
  await new Promise((done) => {
    const step = (now) => {
      const at = (now - began) / 1000;
      if (!canvas.isConnected || at >= length) return done();
      frame(pen, film, at);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  stopTune();
  if (!recorder) return;
  await new Promise((done) => { recorder.onstop = done; recorder.stop(); });
  if (!canvas.isConnected) return;

  const kind = recorder.mimeType.includes("mp4") ? "mp4" : "webm";
  const file = new File(parts, `wanderlens-day-${d + 1}.${kind}`, { type: `video/${kind}` });
  const url = URL.createObjectURL(file);
  const video = el("video", { src: url, controls: true, playsInline: true, loop: true, className: "movie" });
  const keep = el("button", { textContent: "Save or share my movie" });
  keep.onclick = () => {
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
    el("a", { href: url, download: file.name }).click();
  };
  const again = el("button", { className: "ghost", textContent: "Change photos or film again" });
  again.onclick = () => makeMovie(d);
  results.replaceChildren(video, keep, again);
  notify("🎬", "Your movie is ready", "Save it or share it.");
}

// from Today: pick which day, today's first
function chooseMovie() {
  if (!state.plan?.days.some((day) => day.stops.length)) return status("Make a plan first: your movie is one of its days.");
  const today = new Date().toLocaleDateString("en-CA");
  const now = state.plan.days.findIndex((day) => day.date === today);
  if (state.plan.days.length === 1 || now >= 0) return makeMovie(Math.max(0, now));
  const results = openSheet("Which day?");
  results.replaceChildren(...state.plan.days.map((day, i) => {
    const node = el("button", { textContent: `Day ${i + 1} · ${day.stops.length} places`, disabled: !day.stops.length });
    node.onclick = () => makeMovie(i);
    return node;
  }));
}
