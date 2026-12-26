"use strict";
// The first visit: what is here, where it lives, and where home is. Also opened from Help.

const TOUR_SEEN = "wanderlens-tour";
const TOUR = [
  ["👋", "Everyday and on trips", "WanderLens finds your way, plans your days and keeps you company. Five tabs at the bottom. Here is what each one does."],
  ["☀️", "Today", "One tap to Home, Work or Gym. Can't decide? I'm hungry and Somewhere new pick a place near you. Also Magic Lens, Trip Movie and Get me out of this."],
  ["✨", "Create and Plan", "Pick the places you like, add your hotel, and get each day written out around the weather and holidays."],
  ["🧭", "Help", "Get me there compares walking, transit and taxi. Find a pharmacy, toilet or food nearby. Airport to hotel for New York."],
  ["🧳", "Trips", "Your saved trips. Open one to carry on or share it."],
];

function setHomeStep(finish) {
  const note = el("p", { textContent: "Then going home is one tap from anywhere. It stays on this phone." });
  const locate = el("button", { textContent: "📍 I'm at home now" });
  locate.onclick = () => busy(locate, async () => {
    clip("home"); // started inside the tap
    const [lat, lon] = await here();
    keepSpot("home", { place_id: "home", name: "Home", address: "", category: "home", lat, lon });
    finish();
    notify("🏠", "Home saved", "Change it any time on Today.");
  });
  const type = el("button", { className: "ghost", textContent: "Type my address" });
  type.onclick = () => { finish(); setSpot("home", "Home"); };
  const later = el("button", { className: "text-button", textContent: "Later" });
  later.onclick = finish;
  return [el("i", { textContent: "🏠" }), el("h2", { textContent: "Where is home?" }), note, locate, type, later];
}

function openTour() {
  $("tour")?.remove();
  const card = el("div", { className: "tour-card" });
  const box = el("div", { id: "tour", role: "dialog", ariaLabel: "How WanderLens works" }, card);
  const finish = () => {
    box.remove();
    try { localStorage.setItem(TOUR_SEEN, "1"); } catch { /* private mode */ }
  };
  const show = (n) => {
    if (n === TOUR.length) return card.replaceChildren(...setHomeStep(finish));
    const [mark, title, text] = TOUR[n];
    const next = el("button", { textContent: "Next" });
    next.onclick = () => { if (!n) clip("welcome"); show(n + 1); };
    const skip = el("button", { className: "text-button", textContent: "Skip" });
    skip.onclick = finish;
    card.replaceChildren(el("i", { textContent: mark }), el("h2", { textContent: title }), el("p", { textContent: text }),
      el("small", { textContent: `${n + 1} of ${TOUR.length + 1}` }), next, skip);
  };
  show(0);
  document.body.append(box);
}

$("how").onclick = openTour;
// not over someone else's shared trip
try {
  if (!localStorage.getItem(TOUR_SEEN) && !location.search) openTour();
} catch { /* private mode: it stays in Help */ }
