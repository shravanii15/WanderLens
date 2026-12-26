"use strict";
// The fun layer: sounds made on the phone, the phone's own voice, confetti and "Play my day".
// Nothing is downloaded and nothing is sent anywhere.

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let muted = false;
try { muted = localStorage.getItem("wanderlens-muted") === "1"; } catch { /* private mode */ }
let audio;

// Call from a tap: iPhones only allow sound that a touch started.
function sound(kind) {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (muted || !Context) return;
  audio ??= new Context();
  audio.resume();
  const tone = (from, to, start, length, volume, type = "sine") => {
    const osc = audio.createOscillator(), gain = audio.createGain();
    const at = audio.currentTime + start;
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + length);
  };
  if (kind === "stamp") {
    tone(180, 40, 0, 0.22, 0.7);
    tone(900, 120, 0, 0.06, 0.18, "square");
  } else if (kind === "ding") {
    tone(988, 988, 0, 0.14, 0.22);
    tone(1319, 1319, 0.11, 0.45, 0.2);
  } else if (kind === "tap") {
    // a tiny soft click, like a fingernail on glass
    tone(1500, 900, 0, 0.035, 0.07);
  } else if (kind === "tab") {
    tone(620, 930, 0, 0.07, 0.09);
  } else if (kind === "pop") {
    tone(520, 880, 0, 0.09, 0.2, "triangle");
    tone(1175, 1175, 0.08, 0.3, 0.14);
  } else if (kind === "ring") {
    // the warble of a phone: two notes swapping quickly, two bursts
    for (const burst of [0, 0.6]) {
      for (let i = 0; i < 10; i++) tone(i % 2 ? 1400 : 1100, i % 2 ? 1400 : 1100, burst + i * 0.04, 0.045, 0.2, "square");
    }
  } else if (kind === "fanfare") {
    [523, 659, 784, 1047].forEach((note, i) => tone(note, note, i * 0.12, i === 3 ? 0.6 : 0.18, 0.25, "triangle"));
  } else {
    tone(320, 720, 0, 0.3, 0.12);
  }
}

// Every button answers when you touch it. Quiet on the call screen, and off with sounds off.
document.addEventListener("click", (event) => {
  const hit = event.target.closest?.("button, summary, a.go, a.sos");
  if (!hit || !event.isTrusted || hit.closest("#call")) return;
  sound(hit.closest("nav") ? "tab" : "tap");
}, true);

// True the first time today, so a reminder never nags.
function firstToday(key) {
  const today = new Date().toDateString();
  try {
    if (localStorage.getItem(`wanderlens-told-${key}`) === today) return false;
    localStorage.setItem(`wanderlens-told-${key}`, today);
    return true;
  } catch { return false; }
}

// A pop-up with a chime that drops from the top. Tapping it does what it offers.
let popTimer;
function notify(mark, title, text, action) {
  clearTimeout(popTimer);
  $("pop")?.remove();
  const node = el("button", { id: "pop" }, el("i", { textContent: mark }), el("span", {}, el("strong", { textContent: title }), el("small", { textContent: text })));
  node.setAttribute("aria-live", "polite");
  node.onclick = () => { node.remove(); action?.(); };
  document.body.append(node);
  sound("pop");
  navigator.vibrate?.(60);
  popTimer = setTimeout(() => node.remove(), 6000);
}

// Recorded lines (made once with the open-source Kokoro voice, see scripts/make_voices.py).
const clips = new Map();

function loadClip(name) {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return Promise.resolve(null);
  audio ??= new Context();
  if (!clips.has(name)) {
    clips.set(name, fetch(`/static/voice/${name}.mp3`)
      .then((reply) => (reply.ok ? reply.arrayBuffer() : Promise.reject(new Error("missing"))))
      .then((bytes) => audio.decodeAudioData(bytes))
      .catch(() => { clips.delete(name); return null; }));
  }
  return clips.get(name);
}

// Call from a tap. Says nothing when sounds are off.
function clip(name) {
  if (muted) return;
  const ready = loadClip(name);
  audio?.resume();
  ready.then((buffer) => {
    if (!buffer) return;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.start();
  });
}

// Speaks a line and resolves when it is done. A timer covers browsers that never say so.
function say(text) {
  return new Promise((done) => {
    const wait = 900 + text.length * 70;
    if (muted || !window.speechSynthesis) return setTimeout(done, wait);
    const line = new SpeechSynthesisUtterance(text);
    line.rate = 1.02;
    const timer = setTimeout(done, wait + 3000);
    line.onend = line.onerror = () => { clearTimeout(timer); done(); };
    speechSynthesis.speak(line);
  });
}

function confetti() {
  if (calm()) return;
  const colours = ["#c96f55", "#54295a", "#f2b84b", "#2f7d6d", "#e8798f"];
  const box = el("div", { className: "confetti", ariaHidden: "true" });
  for (let i = 0; i < 90; i++) {
    const piece = el("i");
    Object.assign(piece.style, {
      left: `${Math.random() * 100}%`, background: colours[i % colours.length],
      animationDelay: `${Math.random() * 0.5}s`, animationDuration: `${1.8 + Math.random() * 1.4}s`,
    });
    box.append(piece);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 4000);
}

// The stamp comes down on the whole screen.
function slam(top, bottom) {
  const mark = el("div", { className: "slam", ariaHidden: "true" }, el("b", { textContent: top }), el("span", { textContent: bottom }));
  document.body.append(mark);
  setTimeout(() => mark.remove(), 1300);
}

function celebrate(stopName, complete) {
  sound("stamp");
  slam("BEEN HERE", "✓");
  window.speechSynthesis?.cancel();
  say(`Stamped. ${stopName}.`);
  if (!complete) return;
  setTimeout(() => {
    sound("fanfare");
    confetti();
    slam("DAY", "COMPLETE");
    say("Day complete. Well done, explorer!");
  }, 900);
}

let playing = 0; // a new run or "Stop" ends the one before

function stopPlaying() {
  playing++;
  window.speechSynthesis?.cancel();
  $("player")?.remove();
}

async function playDay(d) {
  const day = state.plan.days[d];
  if (!day.stops.length) return status("Nothing planned on this day.");
  stopPlaying();
  const run = playing;
  sound("whoosh");

  const caption = el("p");
  const voice = el("button", { className: "ghost", textContent: muted ? "Sound off" : "Sound on" });
  voice.onclick = () => {
    muted = !muted;
    try { localStorage.setItem("wanderlens-muted", muted ? "1" : "0"); } catch { /* private mode */ }
    if (muted) window.speechSynthesis?.cancel();
    voice.textContent = muted ? "Sound off" : "Sound on";
  };
  const stop = el("button", { className: "ghost", textContent: "Stop" });
  stop.onclick = () => { stopPlaying(); renderPlan(); };
  document.body.append(el("div", { id: "player", role: "status" }, caption, el("div", {}, voice, stop)));
  $("map").scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });

  const tell = async (text) => {
    if (run !== playing) return;
    caption.textContent = text;
    await say(text);
  };
  const about = season.days.find((s) => s.date === day.date);
  const weather = about?.high == null ? "" :
    ` ${about.kind === "forecast" ? "The forecast is" : "It is usually about"} ${Math.round(about.high * 9 / 5 + 32)} degrees Fahrenheit.`;
  await tell(`Day ${d + 1} in ${state.trip.city || "your city"}. ${plural(day.stops.length, "stop")}.${weather}`);
  for (const event of about?.events ?? []) await tell(`Heads up: ${event.name}.`);

  for (const [n, item] of day.stops.entries()) {
    if (run !== playing) return;
    if (map) map[calm() ? "setView" : "flyTo"]([item.place.lat, item.place.lon], 16, { duration: 1.8 });
    sound("whoosh");
    const travel = !item.travel_mode ? "" : ` About ${item.travel_minutes} minutes ${item.travel_mode === "walk" ? "on foot" : "by transit"}.`;
    await tell(`${n === 0 ? "First" : "Next"}, at ${item.arrive}, ${item.place.name}.${travel}`);
  }
  await tell("That is your day. Collect your stamps, and have fun!");
  if (run !== playing) return;
  stopPlaying();
  renderPlan();
}
