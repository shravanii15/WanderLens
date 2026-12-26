"use strict";
// One code that carries you to another phone: the key to your saved trips, your places and your stamps.
// Photos and voice recordings are too big for a code and stay on the phone.

const CODE_START = "WL1.";
const BACKUP_KEYS = ["wanderlens-spots", "wanderlens-stamps", "wanderlens-caller"];

function backupCode() {
  const kept = { key: deviceKey() };
  for (const name of BACKUP_KEYS) kept[name] = localStorage.getItem(name) ?? undefined;
  return CODE_START + btoa(encodeURIComponent(JSON.stringify(kept)));
}

// Throws unless the text is a whole code; only the names above are ever written.
function restoreCode(text) {
  let kept;
  try {
    const code = text.replace(/\s/g, "");
    if (!code.startsWith(CODE_START)) throw new Error();
    kept = JSON.parse(decodeURIComponent(atob(code.slice(CODE_START.length))));
    if (!/^[0-9a-f]{64}$/.test(kept.key)) throw new Error();
    for (const name of BACKUP_KEYS) if (kept[name] && name !== "wanderlens-caller") JSON.parse(kept[name]);
  } catch {
    throw new Error("That is not a whole backup code. Copy all of it and try again.");
  }
  localStorage.setItem("wanderlens-key", kept.key);
  for (const name of BACKUP_KEYS) if (typeof kept[name] === "string") localStorage.setItem(name, kept[name]);
}

function openBackup() {
  const results = openSheet("Backup code");
  const copy = el("button", { textContent: "📋 Copy my code" });
  copy.onclick = () => busy(copy, async () => {
    await navigator.clipboard.writeText(backupCode());
    notify("🔐", "Code copied", "Keep it in your notes. Anyone who has it can see your trips.");
  });
  const input = el("input", { placeholder: "Paste a code from your other phone", ariaLabel: "Backup code", autocomplete: "off" });
  const restore = el("button", { className: "ghost", textContent: "Bring my things back" });
  restore.onclick = () => busy(restore, async () => {
    if (!window.confirm("This replaces what is on this phone with what the code holds. Copy this phone's code first if you want to keep it.")) return;
    restoreCode(input.value);
    location.reload();
  });
  results.replaceChildren(
    el("p", { className: "hint", textContent: "Your saved trips, Home, Work, Gym and stamps, on any phone. No email or password. Photos and recordings stay on this phone." }),
    copy,
    el("p", { className: "hint", textContent: "Treat it like a password: do not share it." }),
    input, restore);
}

$("backup").onclick = openBackup;
