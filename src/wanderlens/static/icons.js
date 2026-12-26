"use strict";
// Thin line icons, drawn here so the app needs no icon library.

const ICONS = {
  create: "M12 5v14M5 12h14",
  map: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14",
  help: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM5.6 5.6l3.6 3.6M14.8 14.8l3.6 3.6M18.4 5.6l-3.6 3.6M9.2 14.8l-3.6 3.6",
  trips: "M4 8h16v12H4zM9 8V4h6v4",
  photo: "M4 7h4l2-3h4l2 3h4v13H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
  toilet: "M5 10h14a7 6 0 0 1-14 0zM9 16l-1 5h8l-1-5M7 10V4h4v6",
  pharmacy: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
  cash: "M3 6h18v12H3zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  water: "M12 3s6 7 6 11.5a6 6 0 0 1-12 0C6 10 12 3 12 3z",
  metro: "M7 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM5 10h14M9 14h.01M15 14h.01M8 17l-2 4M16 17l2 4",
  hospital: "M4 21V5h16v16M2 21h20M12 8v6M9 11h6",
  police: "M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z",
  ferry: "M4 15l2-6h12l2 6M9 9V5h6v4M3 19c2 2 4 2 6 0 2 2 4 2 6 0 2 2 4 2 6 0",
  go: "M5 19 19 5M9 5h10v10",
  food: "M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-2.500 1-4 4-4 8h4",
  sound: "M4 9v6h4l5 4V5L8 9zM16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11",
  steps: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  close: "M6 6l12 12M18 6 6 18",
  today: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2",
  home: "M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10",
  work: "M3 8h18v12H3zM9 8V4h6v4M3 13h18",
  gym: "M3 9v6M6 6v12M18 6v12M21 9v6M6 12h12",
  layers: "M12 3 2 8l10 5 10-5zM2 13l10 5 10-5",
  scene: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01",
};

function icon(name) {
  const node = document.createElement("span");
  node.className = "icon";
  node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
  return node;
}

for (const slot of document.querySelectorAll("[data-icon]")) slot.replaceWith(icon(slot.dataset.icon));
