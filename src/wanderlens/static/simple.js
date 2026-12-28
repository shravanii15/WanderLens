"use strict";
// Simple mode: for someone who finds phones or streets hard. Few choices, very large, read aloud.
// A family member can turn it on and set the home address and the number to call.

const SIMPLE = "wanderlens-simple";
const FAMILY = "wanderlens-family"; // {name, phone}

function family() {
  try { return JSON.parse(localStorage.getItem(FAMILY)); } catch { return null; }
}

function simpleButton(icon, title, run, className = "") {
  const node = el("button", { className: `big ${className}` }, el("i", { textContent: icon }), el("span", { textContent: title }));
  node.onclick = run;
  return node;
}

// Short walks start at once. Longer ones offer the choice in plain words.
async function simpleGo(place) {
  muted = false; // directions are the point
  const at = await here().catch(() => null);
  if (at && metres(at, place.lat, place.lon) <= 1600) {
    $("sheet")?.remove();
    return walkWith(place);
  }
  const box = openSheet(`To ${place.name}`);
  const then = (run) => () => { $("sheet")?.remove(); run(); };
  box.replaceChildren(
    el("p", { className: "simple-note", textContent: at ? `It is ${far(metres(at, place.lat, place.lon))} away. How will you go?` : "Turn on location, then choose how you will go." }),
    simpleButton("🚌", "Bus or train", then(() => getThere(place))),
    simpleButton("🚗", "By car", then(() => walkWith(place, "drive"))),
    simpleButton("🚶", "Walk", then(() => walkWith(place))));
}

function simpleHome() {
  const home = mySpots().home ?? state.hotel;
  if (home) return simpleGo(home);
  status("First tell me where home is.");
  setSpot("home", "Home");
}

function simpleSearch() {
  const box = openSheet("Where do you want to go?");
  const input = el("input", { placeholder: "Say or type the place", ariaLabel: "Where do you want to go", className: "simple-input" });
  const results = el("div");
  const look = async () => {
    const query = input.value.trim();
    if (query.length < 2) throw new Error("Say or type the place first.");
    results.replaceChildren(el("p", { className: "simple-note", textContent: "Looking…" }));
    const found = await findNear(query);
    if (!found.length) return results.replaceChildren(el("p", { className: "simple-note", textContent: "I could not find it. Try the street name." }));
    results.replaceChildren(el("p", { className: "simple-note", textContent: "Tap the right one:" }), ...found.slice(0, 3).map((place) => {
      const pick = el("button", { className: "ghost result big-result" }, el("strong", { textContent: place.name }), el("small", { textContent: place.address }));
      pick.onclick = () => simpleGo(place);
      return pick;
    }));
  };
  const go = simpleButton("🔎", "Find it", () => busy(go, look));
  input.onkeydown = (event) => { if (event.key === "Enter") go.click(); };
  const Listen = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const talk = Listen ? simpleButton("🎤", "Speak", () => {
    const ear = new Listen();
    ear.lang = "en-US";
    ear.onresult = (event) => { input.value = event.results[0][0].transcript; go.click(); };
    ear.onerror = () => status("I did not hear that. You can type it instead.");
    ear.start();
  }) : "";
  box.replaceChildren(input, talk, go, results);
}

function setFamily(after) {
  const box = openSheet("Who should you call?");
  const name = el("input", { value: family()?.name ?? "", placeholder: "Name, for example Priya", ariaLabel: "Family name", maxLength: 30 });
  const phone = el("input", { type: "tel", value: family()?.phone ?? "", placeholder: "Phone number", ariaLabel: "Family phone number", maxLength: 20 });
  const save = el("button", { textContent: "Save" });
  save.onclick = () => {
    const number = phone.value.replace(/[^\d+]/g, "");
    if (!name.value.trim() || number.length < 5) return status("Fill in both the name and the number.");
    localStorage.setItem(FAMILY, JSON.stringify({ name: name.value.trim(), phone: number }));
    $("sheet")?.remove();
    if ($("simple")) openSimple();
    if (typeof after === "function") after();
  };
  box.replaceChildren(name, phone, save);
}

function openSimple() {
  $("simple")?.remove();
  localStorage.setItem(SIMPLE, "1");
  document.body.classList.add("simple");
  const person = family();
  const call = person ? el("a", { className: "big", href: `tel:${person.phone}` }, el("i", { textContent: "📞" }), el("span", { textContent: `Call ${person.name}` }))
    : simpleButton("📞", "Add a family number", setFamily);
  if (person) call.dataset.person = person.name;
  const emergency = el("a", { className: "big danger", href: "tel:911" }, el("i", { textContent: "🚑" }), el("span", { textContent: "Emergency 911" }));
  const send = simpleButton("📍", "Send where I am", () => busy(send, shareWhereIAm));
  const leave = el("button", { className: "text-button", textContent: "Leave simple mode" });
  leave.onclick = () => {
    if (!confirm("Go back to the full app?")) return;
    localStorage.removeItem(SIMPLE);
    document.body.classList.remove("simple");
    $("simple").remove();
    show("today");
  };
  const setup = el("details", {}, el("summary", { textContent: "For family: set up" }),
    simpleButton("🏠", mySpots().home ? `Home: ${mySpots().home.name}` : "Set home", () => setSpot("home", "Home")),
    simpleButton("👤", "Change the family number", setFamily), leave);
  document.body.append(el("div", { id: "simple" },
    el("h1", { textContent: "Where to?" }),
    simpleButton("🏠", "Take me home", simpleHome),
    simpleButton("🗺️", "Take me somewhere", simpleSearch),
    simpleButton("🆘", "I'm lost", openLost, "danger"), simpleButton("🎙️", "Ask out loud", openVoice), call, send, emergency, setup));
  // the emergency number follows where the phone is: India has 112
  here().then(([lat, lon]) => {
    if (!(lat > 6 && lat < 36 && lon > 68 && lon < 98)) return;
    emergency.href = "tel:112";
    emergency.lastChild.textContent = "Emergency 112";
  }).catch(() => {});
}

// a family member can send a link ending in ?simple=1
if (localStorage.getItem(SIMPLE) || new URLSearchParams(location.search).has("simple")) openSimple();
