"use strict";
// Shared state and helpers for the whole app.

const $ = (id) => document.getElementById(id);
const DAY_COLORS = ["#0f766e", "#b45309", "#7c3aed", "#be123c", "#1d4ed8", "#4d7c0f", "#a21caf"];
const TRIP_FIELDS = ["city", "start", "days", "pace", "hotel"];

// plan: what is on screen; tripId: set once saved; shared: opened from someone's link
const state = { mentions: [], matches: [], hotel: null, plan: null, trip: null, tripId: null, dirty: false, shared: false, step: 1 };
let saving = false; // whether the server has a database

// A quiet background for places without a photo, so the grid stays varied.
const TONES = ["#e8e2d8", "#dfe4dc", "#e6dcd6", "#dbe1e6", "#e9e3cf"];
const tone = (text) => TONES[[...text].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % TONES.length];


function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const link = (href, text) => el("a", { href, textContent: text, target: "_blank", rel: "noopener" });

let statusTimer;
function status(message, keep = false) {
  clearTimeout(statusTimer);
  $("status").textContent = message;
  if (message && !keep) statusTimer = setTimeout(() => { $("status").textContent = ""; }, 5000);
}

function deviceKey() {
  let key = localStorage.getItem("wanderlens-key");
  if (!key) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem("wanderlens-key", key);
  }
  return key;
}

async function api(method, path, body) {
  const headers = { "X-Device-Key": deviceKey() };
  if (body) headers["Content-Type"] = "application/json";
  // asking twice is harmless for these; making a new trip or account twice is not
  const again = method === "GET" || method === "PUT" || /^\/api\/(schedule|plan|season|itinerary|route|transit|walk|drive|open)/.test(path);
  let response;
  for (let attempt = 0; ; attempt++) {
    const last = !again || attempt >= 3;
    try {
      response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
      if (last || ![502, 503, 504].includes(response.status)) break;
    } catch (error) {
      if (last || !navigator.onLine) throw error;
    }
    status("Waking up the server, one moment…");
    await new Promise((done) => setTimeout(done, 2000 * (attempt + 1)));
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === "string" ? error.detail : "Something went wrong.");
  }
  return response.status === 204 ? null : response.json();
}

// Anything unexpected is said plainly; the trip on the phone is untouched.
window.addEventListener("unhandledrejection", (event) => {
  if (event.reason instanceof TypeError && !navigator.onLine) status("No connection. Your trip is still here.");
});
window.addEventListener("error", (event) => {
  if (event.error) status("Something went wrong there. Your trip is safe. Close and reopen if it stays.");
});

async function busy(button, task) {
  button.disabled = true;
  try {
    await task();
  } catch (error) {
    status(error instanceof TypeError ? "No connection. Try again." : error.message);
  } finally {
    button.disabled = false;
  }
}

function persist() {
  const form = {};
  for (const id of TRIP_FIELDS) form[id] = $(id).value;
  // a friend's trip on screen must not overwrite your own draft
  if (state.shared) return;
  try {
    localStorage.setItem("wanderlens", JSON.stringify({ form, ...state }));
  } catch { /* private mode or full storage: the app still works */ }
}

function show(view) {
  for (const name of ["today", "new", "plan", "help", "trips", "me"]) $(`view-${name}`).hidden = name !== view;
  for (const tab of document.querySelectorAll("nav button")) tab.classList.toggle("on", tab.dataset.view === view);
  window.scrollTo(0, 0);
  if (view !== "plan" && typeof stopPlaying === "function") stopPlaying();
  document.querySelector(".dock").hidden = view !== "new";
  if (view === "plan") renderPlan();
  if (view === "today") renderToday();
  if (view === "me") renderMe();
  if (view === "help") busy($("help-tab"), renderHelp);
  if (view === "trips") busy($("trips-tab"), renderTrips);
}

// Every phone number asks first: an emergency line must never be rung by a stray tap.
document.addEventListener("click", (event) => {
  const call = event.target.closest?.('a[href^="tel:"]');
  if (!call) return;
  const number = call.getAttribute("href").slice(4);
  const question = call.dataset.person ? `Call ${call.dataset.person} now?`
    : `Call ${number} now?\n\nThis rings real emergency services. Only continue if you need help.`;
  if (!window.confirm(question)) event.preventDefault();
}, true);

// What to tell someone when the phone only knows roughly where it is.
const roughly = (accuracy) => accuracy > 100
  ? `Only accurate to about ${accuracy > 1000 ? `${Math.round(accuracy / 1000)} km` : `${Math.round(accuracy)} m`}. Turn on Precise Location in your phone's settings.`
  : "";
