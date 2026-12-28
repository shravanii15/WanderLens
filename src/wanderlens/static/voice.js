"use strict";
// Talk to me: say or tap what you need, and hear the answer. Plain rules, no AI service.

const spokenTime = (clock) => new Date(`2000-01-01T${clock}`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

// Today's entries, or the next day that has any, from whichever kind of plan is open.
function voiceDay() {
  const [today, now] = localNow().split("T");
  const days = state.plan?.days ?? [];
  const d = days.findIndex((day, i) => day.date >= today && entriesOf(i).length);
  if (d < 0) return null;
  const entries = entriesOf(d);
  const isToday = days[d].date === today;
  const next = isToday ? entries.find((e) => e.time && e.time >= now) : entries[0];
  return { entries, next, isToday, date: days[d].date };
}

function entriesOf(d) {
  if (state.trip?.agenda?.length) return state.trip.agenda.filter((item) => item.day === d);
  return (state.plan?.days[d]?.stops ?? []).map((s) => ({ time: s.arrive, title: s.place.name, place_id: s.place.place_id, then: "" }));
}

const voicePlace = (id) => state.plan?.days.flatMap((day) => day.stops).find((s) => s.place.place_id === id)?.place;

// Returns what to say, and optionally a button for the screen.
async function voiceAnswer(words) {
  const text = words.toLowerCase().replace(/[?.!,]/g, "").trim();
  const day = voiceDay();
  const noPlan = { say: "You have no trip coming up. Upload an itinerary or make a plan first." };

  if (/\blost\b/.test(text)) return { say: "Stay calm. I am opening the lost screen.", action: ["I'm lost", openLost], run: true };
  const change = await helperAnswer(words);
  if (change) return change;
  if (/\b(next|after this|up now)\b/.test(text)) {
    if (!day) return noPlan;
    if (!day.next) return { say: "That was the last thing for today." };
    const { next } = day;
    const place = voicePlace(next.place_id);
    const when = day.isToday ? "Next" : `On ${dayName(day.date)}, first`;
    return {
      say: `${when}: ${next.title}${next.time ? ` at ${spokenTime(next.time)}` : ""}.${next.then ? ` After that: ${next.then}` : ""}`,
      action: place && [`Take me to ${next.title}`, () => simpleGo(place)],
    };
  }
  if (/\b(read|my day|today|plan|schedule|itinerary)\b/.test(text)) {
    if (!day) return noPlan;
    const list = day.entries.map((e) => `${e.time ? `${spokenTime(e.time)}, ` : ""}${e.title}`).join(". ");
    return { say: `${day.isToday ? "Today" : dayName(day.date)}: ${list}.` };
  }
  if (/\bhome\b|\bhotel\b/.test(text)) {
    const home = mySpots().home ?? state.hotel;
    if (!home) return { say: "I do not know where home is yet. Set it first.", action: ["Set home", () => setSpot("home", "Home")] };
    return { say: "Let's get you home.", action: [`Go to ${home.name}`, () => simpleGo(home)] };
  }
  const nearby = [["Food", /\b(food|hungry|eat|restaurant|coffee|cafe)\b/], ["Toilets", /\b(toilet|bathroom|restroom|washroom)/], ["Pharmacy", /\b(pharmacy|medicine|chemist)\b/]]
    .find(([, pattern]) => pattern.test(text));
  if (nearby) {
    const [mark, label, filter] = ALONG.find(([, name]) => name === nearby[0]);
    return { say: `Looking for ${label.toLowerCase()} near you.`, action: [`${mark} Show ${label.toLowerCase()}`, () => findNearby(label, filter)], run: true };
  }
  if (/where am i|around me|live map/.test(text)) return { say: "Here is the map around you.", action: ["Open the live map", liveMap], run: true };
  if (/\b(help|emergency|police|ambulance)\b/.test(text)) {
    return { say: "If you are in danger, call emergency services. The button is on the Help screen.", action: ["Open Help", () => show("help")] };
  }
  const wanted = text.replace(/^(please )?((can you )?(take|bring|get|walk|drive) me|navigate|directions?|how do i get|go|find|where is)( to| for)?\s+/, "");
  if (wanted.length > 1 && wanted !== text) {
    // something in the trip by that name comes first
    const planned = state.plan?.days.flatMap((d) => d.stops).find((s) => s.place.name.toLowerCase().includes(wanted))?.place;
    const place = planned ?? (await findNear(wanted))[0];
    if (!place) return { say: `I could not find ${wanted}. Try the street name.` };
    return { say: `I found ${place.name}. Tap to go.`, action: [`Go to ${place.name}`, () => simpleGo(place)] };
  }
  const [known] = answersTo(text);
  if (known) return { say: known[2], action: known[3] ? [known[3], known[4]] : null };
  return { say: "You can ask what is next, say where to go, or change your plan: move dinner to 8 pm, I'm 30 minutes late, add coffee at 10 am, delete the museum, undo." };
}

// An iPhone only speaks later if it has spoken once during a tap.
function wakeVoice() {
  muted = false;
  window.speechSynthesis?.cancel();
  window.speechSynthesis?.speak(new SpeechSynthesisUtterance(""));
}

function openVoice() {
  wakeVoice();
  const box = openSheet("Talk to me");
  const heard = el("p", { className: "hint", textContent: "Tap the microphone, or tap a question." });
  const reply = el("p", { className: "voice-reply" });
  const extra = el("div");
  const input = el("input", { placeholder: "Or type it here", ariaLabel: "Ask WanderLens out loud" });

  const ask = async (words) => {
    heard.textContent = `You: ${words}`;
    reply.textContent = "…";
    extra.replaceChildren();
    const out = await voiceAnswer(words).catch(() => ({ say: "Something went wrong. Try again." }));
    reply.textContent = out.say;
    say(out.say);
    const offers = out.actions ?? (out.action ? [out.action] : []);
    if (!offers.length) return;
    const buttons = offers.map(([label, run]) => {
      const button = el("button", { textContent: label });
      button.onclick = () => { $("sheet")?.remove(); run(); };
      return button;
    });
    extra.replaceChildren(...buttons);
    const [go] = buttons, act = go.onclick;
    if (out.run) setTimeout(() => { if (go.isConnected) act(); }, 1800);
  };

  const Listen = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const mic = el("button", { className: "mic", textContent: "🎙️", ariaLabel: "Speak" });
  mic.onclick = () => {
    if (!Listen) return status("This phone cannot listen here. Use the keyboard's microphone instead.");
    wakeVoice();
    const ear = new Listen();
    ear.lang = "en-US";
    mic.classList.add("listening");
    heard.textContent = "Listening…";
    ear.onresult = (event) => ask(event.results[0][0].transcript);
    ear.onerror = () => { heard.textContent = "I did not hear that. Try again, or type it."; };
    ear.onend = () => mic.classList.remove("listening");
    ear.start();
  };
  input.onkeydown = (event) => { if (event.key === "Enter" && input.value.trim()) { wakeVoice(); ask(input.value.trim()); } };
  const chips = el("div", { className: "voice-chips" }, ...["What's next?", "I'm 30 minutes late", "Read my day", "Take me home", "I'm hungry", "Find a toilet"].map((words) => {
    const chip = el("button", { className: "ghost", textContent: words });
    chip.onclick = () => { wakeVoice(); ask(words); };
    return chip;
  }));
  box.replaceChildren(mic, heard, reply, extra, chips, input,
    el("p", { className: "hint", textContent: "What you say is turned into text by your phone's own speech service." }));
}

$("talk").onclick = openVoice;
