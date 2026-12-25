"use strict";
// Shared state and helpers for the whole app.

const $ = (id) => document.getElementById(id);
const DAY_COLORS = ["#0f766e", "#b45309", "#7c3aed", "#be123c", "#1d4ed8", "#4d7c0f", "#a21caf"];
const TRIP_FIELDS = ["city", "start", "days", "pace", "hotel"];

// plan: what is on screen; tripId: set once saved; shared: opened from someone's link
const state = { mentions: [], matches: [], hotel: null, plan: null, trip: null, tripId: null, dirty: false, shared: false, step: 1 };
let saving = false; // whether the server has a database

// Decoration only, chosen from the OpenStreetMap category.
const KINDS = [
  [/bakery|pastry/, "🥐", "#ffe8c7"], [/cafe|coffee/, "☕", "#efe0d2"], [/restaurant|fast_food|food|deli/, "🍽️", "#ffe0d6"],
  [/bar|pub|nightclub/, "🍸", "#eadcff"], [/ice_cream|confectionery/, "🍦", "#ffdfea"], [/park|garden|nature/, "🌳", "#d8f3dc"],
  [/museum|gallery|arts/, "🖼️", "#e3e0ff"], [/station|halt/, "🚉", "#dbeafe"], [/bridge|cycleway|footway/, "🌉", "#d6efff"],
  [/theatre|cinema/, "🎭", "#ffe0f0"], [/shop|mall|market|department/, "🛍️", "#fff0c2"], [/hotel|hostel/, "🏨", "#e0f2f1"],
  [/beach/, "🏖️", "#fdf1c7"], [/church|temple|worship|cathedral/, "⛪", "#ece8f5"], [/view|tower|attraction|monument|memorial/, "📸", "#fde2e4"],
];
const kindOf = (category) => KINDS.find(([pattern]) => pattern.test(category))?.slice(1) ?? ["📍", "#ece8f5"];
function tile(category) {
  const [icon, tint] = kindOf(category);
  const node = el("span", { className: "tile", textContent: icon, ariaHidden: "true" });
  node.style.setProperty("--tint", tint);
  return node;
}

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
  const response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === "string" ? error.detail : "Something went wrong.");
  }
  return response.status === 204 ? null : response.json();
}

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
  for (const name of ["new", "plan", "help", "trips"]) $(`view-${name}`).hidden = name !== view;
  for (const tab of document.querySelectorAll("nav button")) tab.classList.toggle("on", tab.dataset.view === view);
  window.scrollTo(0, 0);
  document.querySelector(".dock").hidden = view !== "new";
  if (view === "plan") renderPlan();
  if (view === "help") busy($("help-tab"), renderHelp);
  if (view === "trips") busy($("trips-tab"), renderTrips);
}
