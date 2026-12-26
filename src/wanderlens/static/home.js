"use strict";
// The photo feed on the first screen, and the background the person chooses.

let ideas = { cities: {}, themes: [] };
const THEME_KEY = "wanderlens-theme";
const saved = (name) => state.mentions.some((m) => m.toLowerCase() === name.toLowerCase());

function renderFeed() {
  const city = $("city").value;
  $("city-chips").replaceChildren(...Object.entries(ideas.cities).map(([name, places]) => {
    const story = el("button", { className: name === city ? "story on" : "story" },
      el("img", { src: places[0].photo.url, alt: "" }), el("span", { textContent: name }));
    story.onclick = () => { $("city").value = name; renderChoices(); renderMentions(); persist(); applyTheme(); };
    return story;
  }));
  const places = ideas.cities[city] ?? [];
  $("feed-title").hidden = !places.length;
  $("feed-title").textContent = `Ideas for ${city}`;
  $("feed").replaceChildren(...places.map((place) => {
    const pin = el("article", { className: "pin-card" });
    const save = el("button", { className: saved(place.name) ? "save on" : "save", textContent: saved(place.name) ? "Saved" : "Save" });
    save.onclick = () => {
      if (saved(place.name)) state.mentions = state.mentions.filter((m) => m.toLowerCase() !== place.name.toLowerCase());
      else state.mentions.push(place.name);
      renderMentions();
      persist();
    };
    pin.append(cover(place), save, el("strong", { textContent: place.name }));
    return pin;
  }));
}

const readTheme = () => {
  try { return JSON.parse(localStorage.getItem(THEME_KEY)) || { kind: "paper" }; } catch { return { kind: "paper" }; }
};

function themePhoto(theme) {
  if (theme.kind === "own") return { url: theme.data };
  if (theme.kind === "city") return ideas.cities[$("city").value]?.[0]?.photo;
  return ideas.themes.find((t) => t.name === theme.kind)?.photo;
}

function applyTheme() {
  const photo = themePhoto(readTheme());
  document.body.classList.toggle("themed", !!photo);
  document.body.style.setProperty("--photo", photo ? `url("${photo.url}")` : "none");
  $("theme-credit").replaceChildren(...(photo?.source ? ["Background: ", link(photo.source, photo.credit)] : []));
}

function setTheme(theme) {
  try { localStorage.setItem(THEME_KEY, JSON.stringify(theme)); } catch { return status("That photo is too large to keep."); }
  applyTheme();
  $("sheet")?.remove();
}

// The person's own photo is shrunk and kept on this phone only.
async function useOwnPhoto(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(image.width, image.height));
  const canvas = el("canvas", { width: image.width * scale, height: image.height * scale });
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  setTheme({ kind: "own", data: canvas.toDataURL("image/jpeg", 0.75) });
}

function pickTheme() {
  const results = openSheet("Your background");
  const swatch = (label, photo, theme) => {
    const card = el("button", { className: readTheme().kind === theme.kind ? "swatch on" : "swatch" }, el("span", { textContent: label }));
    if (photo) card.style.backgroundImage = `url("${photo.url}")`;
    card.onclick = () => setTheme(theme);
    return card;
  };
  const input = el("input", { type: "file", accept: "image/*", hidden: true });
  input.onchange = () => input.files[0] && useOwnPhoto(input.files[0]).catch(() => status("Could not read that photo."));
  results.replaceChildren(el("div", { className: "swatches" },
    swatch("Paper", null, { kind: "paper" }),
    swatch("My city", ideas.cities[$("city").value]?.[0]?.photo, { kind: "city" }),
    ...ideas.themes.map((t) => swatch(t.name, t.photo, { kind: t.name })),
    el("label", { className: "swatch own" }, el("span", { textContent: "Your photo" }), input)));
}

async function loadHome() {
  ideas = await (await fetch("/static/ideas.json")).json();
  renderFeed();
  applyTheme();
  if (!$("view-today").hidden) renderToday();
}

for (const button of document.querySelectorAll(".theme-button")) button.onclick = pickTheme;
