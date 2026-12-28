"use strict";
// Your page: sign in, settings, your places. When signed in, those follow you to any phone.

const SYNC_KEYS = ["wanderlens-spots", "wanderlens-stamps", "wanderlens-caller", "wanderlens-voice", "wanderlens-map", "wanderlens-muted", "wanderlens-family"];
const SYNCED = "wanderlens-synced"; // what the account last saw, to spot changes made here

let account = null;
let googleId = null;

const onPhone = () => Object.fromEntries(SYNC_KEYS.map((key) => [key, localStorage.getItem(key)]).filter(([, value]) => value !== null));
const snapshot = () => JSON.stringify(onPhone());

function toPhone(data) {
  for (const key of SYNC_KEYS) if (typeof data[key] === "string") localStorage.setItem(key, data[key]);
  muted = localStorage.getItem("wanderlens-muted") === "1";
}

async function push() {
  if (!account || localStorage.getItem(SYNCED) === snapshot()) return;
  const sent = snapshot();
  try {
    await api("PATCH", "/api/account", { data: JSON.parse(sent) });
    localStorage.setItem(SYNCED, sent);
  } catch { /* offline: tried again shortly */ }
}

// Signing in on a phone that already has things: keep both, the account wins a clash.
function merge(theirs) {
  const mine = onPhone();
  const both = { ...mine, ...theirs };
  const read = (text, empty) => { try { return JSON.parse(text) ?? empty; } catch { return empty; } };
  if (mine["wanderlens-spots"]) {
    both["wanderlens-spots"] = JSON.stringify({ ...read(mine["wanderlens-spots"], {}), ...read(theirs["wanderlens-spots"], {}) });
  }
  if (mine["wanderlens-stamps"]) {
    both["wanderlens-stamps"] = JSON.stringify([...new Set([...read(mine["wanderlens-stamps"], []), ...read(theirs["wanderlens-stamps"], [])])]);
  }
  return both;
}

function signedIn(me) {
  account = me.account;
  toPhone(merge(account.data));
  localStorage.removeItem(SYNCED);
  push();
  showAvatar();
  if (afterSignIn) return afterSignIn(me);
  renderMe(me.recovery_code);
}

// Leaving takes your things off this phone, so the next person does not see them.
async function leave() {
  for (const key of [...SYNC_KEYS, SYNCED, "wanderlens"]) localStorage.removeItem(key);
  location.reload();
}

function showAvatar() {
  $("backup").hidden = !!account;
  for (const node of document.querySelectorAll(".avatar")) {
    node.textContent = account ? account.name.charAt(0).toUpperCase() : "👤";
  }
}

const field = (label, type, extra = {}) => el("input", { type, placeholder: label, ariaLabel: label, ...extra });
const heading = (text) => el("h2", { textContent: text });
const card = (...children) => el("div", { className: "card me-card" }, ...children);
const hint = (text) => el("p", { className: "hint", textContent: text });

function action(text, task, className = "") {
  const node = el("button", { textContent: text, className });
  node.onclick = () => busy(node, task);
  return node;
}

let afterSignIn = null; // set while the welcome page is showing

function signInCard(start = "login") {
  let mode = start;
  const box = card();
  const draw = () => {
    const joining = mode === "register", resetting = mode === "reset";
    const name = field("Your name", "text", { autocomplete: "given-name", maxLength: 60 });
    const email = field("Email", "email", { autocomplete: "email" });
    const code = field("Recovery code", "text", { autocomplete: "off" });
    const password = field(resetting ? "New password" : "Password", "password",
      { autocomplete: mode === "login" ? "current-password" : "new-password" });
    const go = action(joining ? "Create account" : resetting ? "Set new password" : "Sign in", async () => {
      if (!email.value.includes("@")) throw new Error("Type your email.");
      if (mode !== "login" && password.value.length < 8) throw new Error("Use at least 8 characters for the password.");
      const body = { email: email.value, password: password.value };
      if (joining) body.name = name.value;
      if (resetting) body.code = code.value;
      signedIn(await api("POST", `/api/account/${mode}`, body));
    });
    const to = (next, text) => {
      const node = el("button", { className: "text-button", textContent: text });
      node.onclick = () => { mode = next; draw(); };
      return node;
    };
    const google = el("div", { className: "google" });
    box.replaceChildren(heading(joining ? "Create your account" : resetting ? "Forgot password" : "Sign in"),
      hint("Your trips, places and stamps then follow you to any phone."),
      ...(joining ? [name] : []), email, ...(resetting ? [code] : []), password, go, google,
      ...(mode === "login" ? [to("register", "New here? Create an account"), to("reset", "Forgot password?")] : [to("login", "I already have an account")]));
    if (googleId && !resetting) googleButton(google);
  };
  draw();
  return box;
}

let googleReady;

// Google's own script, loaded only when a key is set up and this card is on screen.
function googleButton(box) {
  googleReady ??= new Promise((done, fail) => {
    const script = el("script", { src: "https://accounts.google.com/gsi/client", async: true });
    script.onload = done;
    script.onerror = () => { googleReady = null; fail(); };
    document.head.append(script);
  });
  googleReady.then(() => {
    window.google.accounts.id.initialize({
      client_id: googleId,
      callback: async ({ credential }) => {
        try { signedIn(await api("POST", "/api/account/google", { credential })); } catch (error) { status(error.message); }
      },
    });
    window.google.accounts.id.renderButton(box, { theme: "outline", size: "large", shape: "pill", text: "continue_with", width: 280 });
  }).catch(() => {});
}

// shown once: with no email sending, this is the way back in
function codeCard(code) {
  return card(heading("Save your recovery code"),
    hint("If you forget your password, this is the only way back in. It is shown once."),
    el("p", { className: "recovery", textContent: code }),
    action("📋 Copy it", async () => { await navigator.clipboard.writeText(code); status("Copied. Keep it in your notes."); }));
}

function placesCard() {
  const saved = mySpots();
  return card(heading("My places"), ...REGULARS.map(([key, label]) => {
    const set = el("button", { className: "ghost row-button" }, el("strong", { textContent: label }),
      el("small", { textContent: saved[key]?.name ?? "Tap to set" }));
    set.onclick = () => setSpot(key, label);
    return set;
  }));
}

function settingsCard() {
  const sounds = el("button", { className: "ghost", textContent: muted ? "🔇 Sounds are off" : "🔊 Sounds are on" });
  sounds.onclick = () => {
    muted = !muted;
    localStorage.setItem("wanderlens-muted", muted ? "1" : "0");
    if (!muted) sound("ding");
    sounds.textContent = muted ? "🔇 Sounds are off" : "🔊 Sounds are on";
  };
  const map = el("select", { ariaLabel: "Map colours" }, ...Object.entries(LOOKS).map(([id, { label }]) =>
    el("option", { value: id, textContent: `${label} map`, selected: mapChoice().look === id })));
  map.onchange = () => localStorage.setItem("wanderlens-map", JSON.stringify({ ...mapChoice(), look: map.value }));
  const caller = field("Who the pretend call is from", "text", { value: callerName(), maxLength: 30 });
  caller.onchange = () => localStorage.setItem(CALLER, caller.value.trim() || "Mom");
  const simple = el("button", { className: "ghost", textContent: "👵 Simple mode: big buttons" });
  simple.onclick = openSimple;
  return card(heading("Settings"), simple, sounds, el("label", {}, "Walking map", map), el("label", {}, "Pretend call from", caller),
    el("label", {}, "Caller's voice", voiceRow()));
}

function accountCard() {
  const name = field("Your name", "text", { value: account.name, maxLength: 60 });
  name.onchange = async () => {
    const text = name.value.trim();
    if (!text) return;
    await api("PATCH", "/api/account", { name: text }).then(() => { account.name = text; showAvatar(); status("Name saved."); })
      .catch((error) => status(error.message));
  };
  const current = field("Current password", "password", { autocomplete: "current-password", hidden: !account.has_password });
  const next = field("New password", "password", { autocomplete: "new-password" });
  return card(heading("Account"), hint(account.email), name, current, next,
    action(account.has_password ? "Change password" : "Set a password", async () => {
      if (next.value.length < 8) throw new Error("Use at least 8 characters for the password.");
      await api("POST", "/api/account/password", { current: current.value, password: next.value });
      account.has_password = true;
      status("Password saved.");
      renderMe();
    }, "ghost"),
    action("Sign out", async () => { await push(); await api("POST", "/api/account/logout"); await leave(); }, "ghost"),
    action("Delete my account", async () => {
      if (!window.confirm("Delete your account and every saved trip? This cannot be undone.")) return;
      await api("DELETE", "/api/account");
      await leave();
    }, "text-button danger"));
}

async function download() {
  const trips = saving ? await api("GET", "/api/trips") : [];
  const file = new Blob([JSON.stringify({ account: account && { email: account.email, name: account.name }, trips, onThisPhone: onPhone() }, null, 2)],
    { type: "application/json" });
  const anchor = el("a", { href: URL.createObjectURL(file), download: "wanderlens-my-data.json" });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

function moreCard() {
  const row = (text, run) => {
    const node = el("button", { className: "ghost", textContent: text });
    node.onclick = run;
    return node;
  };
  return card(heading("Your data and help"),
    hint("Photos and voice recordings stay on this phone. Passwords are stored scrambled."),
    action("⬇️ Download my data", download, "ghost"),
    ...(account ? [] : [row("🔐 Backup code", openBackup)]),
    row("💬 Ask WanderLens", openAsk), row("🧭 How it works", openTour));
}

function renderMe(code) {
  $("me-title").textContent = account ? `Hi, ${account.name}` : "You";
  $("me").replaceChildren(...(code ? [codeCard(code)] : []), ...(account ? [] : [signInCard()]),
    placesCard(), settingsCard(), ...(account ? [accountCard()] : []), moreCard());
}

async function loadAccount() {
  const me = await api("GET", "/api/account").catch(() => null);
  if (!me) return;
  account = me.account;
  googleId = me.google_client_id;
  showAvatar();
  if (account) {
    // changes made here while offline go up first; otherwise the account is the newest
    const unsent = localStorage.getItem(SYNCED) !== null && localStorage.getItem(SYNCED) !== snapshot();
    if (unsent) await push();
    else {
      toPhone(account.data);
      localStorage.setItem(SYNCED, snapshot());
    }
    await restoreTrip(); // on a new phone, the trip comes with the sign-in
    if (!$("view-today").hidden) renderToday();
  }
  if (!$("view-me").hidden) renderMe();
}

for (const node of document.querySelectorAll(".avatar")) node.onclick = () => show("me");
setInterval(push, 3000);
document.addEventListener("visibilitychange", () => { if (document.hidden) push(); });
loadAccount().finally(() => {
  // not over someone else's shared trip
  try {
    if (localStorage.getItem(TOUR_SEEN) || location.search) return;
    if (account) openTour();
    else openOpener();
  } catch { /* private mode: the tour stays in Help */ }
});
