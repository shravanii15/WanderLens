"use strict";
// I'm lost: tell someone where you are, call them, or head back. It needs no server:
// the phone's own location and text messages work without one.

const LAST_AT = "wanderlens-last-at";

// India has 112, the US 911.
const emergencyFor = (at) => (at && at[0] > 6 && at[0] < 36 && at[1] > 68 && at[1] < 98 ? "112" : "911");

function lastSeen() {
  try { return JSON.parse(localStorage.getItem(LAST_AT)); } catch { return null; }
}

function lostWords(spot) {
  if (!spot) return "I'm lost and need help. Please call me.";
  const [lat, lon] = spot.at;
  const when = new Date(spot.when).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `I'm lost and need help. Please call me. I was here at ${when} (within about ${Math.max(10, Math.round(spot.accuracy))} m): `
    + `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(5)},${lon.toFixed(5)}`;
}

function openLost() {
  const box = openSheet("I'm lost");
  let spot = lastSeen();
  let problem = "";
  let live = false;

  const draw = () => {
    if (!box.isConnected) return;
    const person = family();
    const words = lostWords(spot);
    const home = mySpots().home ?? state.hotel;
    const number = emergencyFor(spot?.at);
    const big = (icon, title, props, tag = "button") => el(tag, { ...props, className: `big ${props.className ?? ""}` },
      el("i", { textContent: icon }), el("span", { textContent: title }));
    const rows = [el("p", { className: "simple-note", textContent: live ? "Stay where you are if you feel safe. Your location is ready."
      : problem || "Finding where you are…" })];
    if (person) {
      // the phone opens the message ready written; only you can press Send
      rows.push(big("💬", `Text ${person.name} where I am`, { href: `sms:${person.phone}?&body=${encodeURIComponent(words)}` }, "a"));
      const call = big("📞", `Call ${person.name}`, { href: `tel:${person.phone}` }, "a");
      call.dataset.person = person.name;
      rows.push(call);
    } else {
      rows.push(big("👤", "Choose who to tell", { onclick: () => setFamily(openLost) }));
    }
    rows.push(big("📤", "Send by WhatsApp or other", { onclick: () => {
      if (navigator.share) return navigator.share({ text: words }).catch(() => {});
      navigator.clipboard.writeText(words).then(() => status("Message copied. Paste it to someone you trust."));
    } }));
    if (home) rows.push(big("🏠", "Take me back", { onclick: () => simpleGo(home) }));
    rows.push(big("🚑", `Emergency ${number}`, { href: `tel:${number}`, className: "danger" }, "a"));
    box.replaceChildren(...rows);
  };

  const find = () => navigator.geolocation?.getCurrentPosition((position) => {
    spot = { at: [position.coords.latitude, position.coords.longitude], accuracy: position.coords.accuracy, when: Date.now() };
    live = true;
    try { localStorage.setItem(LAST_AT, JSON.stringify(spot)); } catch { /* private mode */ }
    draw();
  }, () => {
    problem = spot ? "I cannot see you right now. The message has the last place I knew."
      : "I cannot see your location. Turn on Location for Safari, or tell them what you see around you.";
    draw();
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
  draw();
  find();
}

document.addEventListener("click", (event) => {
  if (event.target.closest?.(".lost-button")) openLost();
});
