"use strict";
// Get me out of this: a pretend phone call to walk away with, and the real help beside it.
// The call is made up on the phone itself. Nobody is rung.

const CALLER = "wanderlens-caller";
// written the way people talk on the phone, with room for you to answer
const LINES = [
  "Hey! Finally. Where are you?",
  "Mm, okay. I'm like two minutes away.",
  "No, don't wait there. Walk towards the main road, yeah?",
  "Wait, did you eat? Because I'm starving.",
  "Okay. Keep talking to me, I'm listening.",
  "If there's a shop open, just go in and wait for me.",
  "I think I can see the corner. Stay on the line.",
];
const VOICE = "wanderlens-voice";
const RECORDED = "caller-voice"; // a real person, kept beside your photos on this phone
// the ordinary speaking voices; phones also ship singing and joke ones
const NATURAL = /Samantha|Daniel|Karen|Moira|Rishi|Aaron|Arthur|Martha|Nicky|Catherine|Gordon|Tessa|Ava|Evan|Nathan|Zoe|Allison|Susan|Tom|Oliver|Serena|Isha|Veena|Google (US|UK)|Natural|Enhanced|Premium/i;

function phoneVoices() {
  const english = window.speechSynthesis?.getVoices().filter((v) => v.lang.startsWith("en")) ?? [];
  const natural = english.filter((v) => NATURAL.test(v.name));
  return natural.length ? natural : english;
}

const chosenVoice = () => {
  let name = "";
  try { name = localStorage.getItem(VOICE) ?? ""; } catch { /* private mode */ }
  const voices = phoneVoices();
  return voices.find((v) => v.name === name) ?? voices.find((v) => /Enhanced|Premium|Natural/i.test(v.name)) ?? null;
};

// one line in the chosen voice; a timer covers phones that never say they have finished
function speakAs(text) {
  return new Promise((done) => {
    if (!window.speechSynthesis) return setTimeout(done, 2500);
    const line = new SpeechSynthesisUtterance(text);
    const voice = chosenVoice();
    if (voice) line.voice = voice;
    const timer = setTimeout(done, 3500 + text.length * 80);
    line.onend = line.onerror = () => { clearTimeout(timer); done(); };
    speechSynthesis.speak(line);
  });
}

const context = () => {
  const Context = window.AudioContext || window.webkitAudioContext;
  return Context ? (audio ??= new Context()) : null;
};
const recording = () => photoStore("readonly", (store) => store.get(RECORDED)).catch(() => null);

// The phone listens only for how loud you are, so the caller can wait until you finish.
// No words are recognised, and nothing is recorded or sent anywhere.
async function openEar(call) {
  const speakers = context();
  if (!speakers || !navigator.mediaDevices?.getUserMedia) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (pretend !== call) return stream.getTracks().forEach((track) => track.stop());
    call.mic = stream;
    call.ear = speakers.createAnalyser();
    speakers.createMediaStreamSource(stream).connect(call.ear);
  } catch { /* without the microphone the caller just leaves pauses */ }
}

// Resolves a moment after you stop talking, or after a while if you say nothing.
function yourTurn(call) {
  return new Promise((done) => {
    if (!call.ear) return call.timers.push(setTimeout(done, 3500 + Math.random() * 2000));
    const wave = new Float32Array(call.ear.fftSize);
    const start = Date.now();
    let spoke = 0, room = 0.01;
    const check = () => {
      if (pretend !== call) return;
      call.ear.getFloatTimeDomainData(wave);
      const level = Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length);
      const now = Date.now();
      // louder than the room by a clear margin counts as your voice
      if (level > Math.max(0.025, room * 3)) spoke = now;
      else room = room * 0.9 + level * 0.1;
      if ((spoke && now - spoke > 900) || (!spoke && now - start > 6000) || now - start > 20000) return done();
      call.timers.push(setTimeout(check, 100));
    };
    check();
  });
}

// Cut a recording into its sentences, at the pauses, so each can wait for your reply.
function sentences(buffer) {
  const data = buffer.getChannelData(0), step = Math.round(buffer.sampleRate * 0.05);
  const loud = [];
  for (let i = 0; i < data.length; i += step) {
    const part = data.subarray(i, i + step);
    loud.push(Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length));
  }
  const floor = Math.max(...loud) * 0.08;
  const found = [];
  let from = null, last = 0;
  loud.forEach((level, i) => {
    if (level <= floor) return;
    if (from !== null && i - last > 12) { found.push([from, last]); from = null; } // 0.6 s of quiet
    from ??= i;
    last = i;
  });
  if (from !== null) found.push([from, last]);
  return found.map(([a, b]) => {
    const start = Math.max(0, a * 0.05 - 0.15);
    return [start, Math.min(buffer.duration, (b + 1) * 0.05 + 0.2) - start];
  });
}

function playPart(call, buffer, [start, length]) {
  return new Promise((done) => {
    const source = context().createBufferSource();
    call.source = source;
    source.buffer = buffer;
    source.connect(context().destination);
    source.onended = done;
    source.start(0, start, length);
  });
}

// The caller says one thing, then it is your turn, until the call ends.
async function converse(call) {
  await openEar(call);
  let say = (n) => speakAs(LINES[n % LINES.length]);
  const bytes = await recording();
  if (bytes) {
    try {
      const buffer = await context().decodeAudioData(bytes.slice(0));
      const parts = sentences(buffer);
      if (parts.length) say = (n) => playPart(call, buffer, parts[n % parts.length]);
    } catch { /* an unreadable recording: use the phone's voice */ }
  }
  for (let n = 0; pretend === call; n++) {
    await say(n);
    if (pretend === call) await yourTurn(call);
  }
}

let pretend = null; // the call that is coming or going on

const callerName = () => {
  try { return localStorage.getItem(CALLER) || "Mom"; } catch { return "Mom"; }
};

function endCall() {
  if (!pretend) return;
  pretend.timers.forEach(clearTimeout);
  clearInterval(pretend.ring);
  clearInterval(pretend.clock);
  pretend.lock?.release().catch(() => {});
  pretend.box?.remove();
  window.speechSynthesis?.cancel();
  const source = pretend.source;
  pretend.mic?.getTracks().forEach((track) => track.stop());
  pretend = null;
  try { source?.stop(); } catch { /* already finished */ }
}

function ringOnce() {
  const was = muted;
  muted = false; // a call that cannot be heard is no help
  sound("ring");
  muted = was;
  navigator.vibrate?.([400, 200, 400]);
}

function incoming() {
  const name = callerName();
  const state_ = el("small", { textContent: "mobile" });
  const answer = el("button", { className: "answer", ariaLabel: "Answer" }, "📞");
  const decline = el("button", { className: "decline", ariaLabel: "Hang up" }, "✕");
  const buttons = el("div", { className: "call-buttons" }, decline, answer);
  const box = el("div", { id: "call" }, el("div", { className: "call-who" },
    el("i", { textContent: name.charAt(0).toUpperCase() }), el("strong", { textContent: name }), state_), buttons);
  document.body.append(box);
  pretend.box = box;
  ringOnce();
  pretend.ring = setInterval(ringOnce, 2600);
  decline.onclick = endCall;
  answer.onclick = () => {
    clearInterval(pretend.ring);
    answer.remove();
    let seconds = 0;
    const tick = () => { state_.textContent = `${Math.floor(seconds / 60)}:${String(seconds++ % 60).padStart(2, "0")}`; };
    tick();
    pretend.clock = setInterval(tick, 1000);
    converse(pretend);
  };
}

function ringIn(seconds) {
  endCall();
  pretend = { timers: [] };
  // inside the tap, or the iPhone will not let the sound and voice play later
  context()?.resume();
  window.speechSynthesis?.speak(new SpeechSynthesisUtterance(" "));
  navigator.wakeLock?.request("screen").then((lock) => { if (pretend) pretend.lock = lock; }).catch(() => {});
  $("sheet")?.remove();
  if (!seconds) return incoming();
  status(`${callerName()} will call in ${seconds < 60 ? `${seconds} seconds` : "1 minute"}. Keep the app open.`);
  pretend.timers.push(setTimeout(incoming, seconds * 1000));
}

async function shareWhereIAm() {
  const at = await here();
  const where = `https://www.google.com/maps/search/?api=1&query=${at[0].toFixed(5)},${at[1].toFixed(5)}`;
  const message = { title: "Where I am", text: "Here is where I am right now.", url: where };
  if (navigator.share) return navigator.share(message).catch(() => {});
  await navigator.clipboard.writeText(where);
  status("Link to where you are copied. Paste it to someone you trust.");
}

// Record a friend or family member saying their part. Nothing is uploaded.
function recorderRow() {
  const note = el("small", { textContent: "Best of all: ask someone to record their side. Pause between sentences for your replies." });
  const main = el("button", { className: "ghost", textContent: "🎙️ Record a real voice" });
  const forget = el("button", { className: "text-button", textContent: "Delete the recording", hidden: true });
  const show = (there) => {
    main.textContent = there ? "✓ Real voice saved. Record again" : "🎙️ Record a real voice";
    forget.hidden = !there;
  };
  recording().then((bytes) => show(!!bytes));
  forget.onclick = async () => {
    await photoStore("readwrite", (store) => store.delete(RECORDED)).catch(() => {});
    show(false);
  };
  let tape = null;
  main.onclick = async () => {
    if (tape) return tape.stop();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return status("Allow the microphone to record a voice.");
    }
    const parts = [];
    tape = new MediaRecorder(stream);
    tape.ondataavailable = (event) => event.data.size && parts.push(event.data);
    tape.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      tape = null;
      const bytes = await new Blob(parts).arrayBuffer();
      await photoStore("readwrite", (store) => store.put(bytes, RECORDED)).catch(() => status("Could not keep the recording."));
      show(true);
    };
    tape.start();
    main.textContent = "⏹ Stop recording";
    setTimeout(() => tape?.state === "recording" && tape.stop(), 45000);
  };
  main.hidden = !window.MediaRecorder || !context();
  note.hidden = main.hidden;
  return el("div", { className: "voice-record" }, note, main, forget);
}

// the voices already on the phone, for when nothing is recorded
function voiceRow() {
  const pick = el("select", { ariaLabel: "Caller's voice" });
  const fill = () => {
    const current = chosenVoice()?.name;
    pick.replaceChildren(...phoneVoices().map((v) => el("option", { value: v.name, textContent: `${v.name} (${v.lang})`, selected: v.name === current })));
    pick.hidden = !pick.options.length;
  };
  fill();
  window.speechSynthesis?.addEventListener("voiceschanged", fill, { once: true });
  pick.onchange = () => {
    try { localStorage.setItem(VOICE, pick.value); } catch { /* private mode */ }
    speechSynthesis.cancel();
    speakAs("Hey! Finally. Where are you?");
  };
  return pick;
}

function openSafety() {
  const results = openSheet("Get me out of this");
  const name = el("input", { value: callerName(), ariaLabel: "Who is calling" });
  name.onchange = () => {
    try { localStorage.setItem(CALLER, name.value.trim() || "Mom"); } catch { /* private mode */ }
  };
  const when = [["Now", 0], ["In 10 sec", 10], ["In 1 min", 60]].map(([label, seconds]) => {
    const node = el("button", { textContent: label });
    node.onclick = () => { name.onchange(); ringIn(seconds); };
    return node;
  });
  const share = el("button", { className: "ghost", textContent: "📍 Send someone where I am" });
  share.onclick = () => busy(share, shareWhereIAm);
  const country = $("city").value === "Mumbai" || $("city").value === "Delhi" ? "112" : "911";
  results.replaceChildren(
    el("p", { className: "hint", textContent: "A pretend call, so you can walk away. Allow the microphone and the caller waits while you talk. Who should it be?" }), name,
    voiceRow(), recorderRow(), el("div", { className: "call-when" }, ...when), share,
    ...(state.hotel ? [goButton(state.hotel, "🏨 Take me to my hotel")] : []),
    el("a", { className: "sos", href: `tel:${country}`, textContent: `In danger? Call ${country}` }));
}
