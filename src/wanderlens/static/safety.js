"use strict";
// Get me out of this: a pretend phone call to walk away with, and the real help beside it.
// The call is made up on the phone itself. Nobody is rung.

const CALLER = "wanderlens-caller";
const LINES = [
  "Hey! There you are. Where are you right now?",
  "Okay. I'm only a couple of minutes away, so start walking towards the main street.",
  "Yes, I can see where you are. Keep talking to me.",
  "Did you eat yet? We're all waiting for you.",
  "Don't stop. Walk into the next shop that is open and wait for me there.",
  "I'm nearly at the corner. Stay on the phone with me.",
];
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
  pretend = null;
}

// two short rising notes, twice, like a phone
function ringOnce() {
  sound("ding");
  pretend?.timers.push(setTimeout(() => sound("ding"), 550));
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
    talk(pretend, 0);
  };
}

// one line, then a pause long enough for you to "reply"
async function talk(call, n) {
  if (pretend !== call) return;
  const voiceless = muted;
  muted = false; // the whole point is to be heard
  const spoken = say(LINES[n % LINES.length]);
  muted = voiceless;
  await spoken;
  if (pretend === call) call.timers.push(setTimeout(() => talk(call, n + 1), 4200));
}

function ringIn(seconds) {
  endCall();
  pretend = { timers: [] };
  // inside the tap, or the iPhone will not let the sound and voice play later
  sound("whoosh");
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
    el("p", { className: "hint", textContent: "A pretend call, so you can walk away. Who should it be?" }), name,
    el("div", { className: "call-when" }, ...when), share,
    ...(state.hotel ? [goButton(state.hotel, "🏨 Take me to my hotel")] : []),
    el("a", { className: "sos", href: `tel:${country}`, textContent: `In danger? Call ${country}` }));
}
