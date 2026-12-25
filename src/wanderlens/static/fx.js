"use strict";
// The screen shown while the app is working: reading, searching or planning.

const SCENES = {
  scan: () => '<div class="scan"><img alt=""><i></i></div>',
  radar: () => '<div class="spinner"></div>',
  route: () => '<svg class="route" viewBox="0 0 220 130"><path pathLength="1" d="M18 108 C60 20 92 130 126 66 S182 20 202 34"/>' +
    '<circle cx="18" cy="108" r="6"/><circle cx="126" cy="66" r="6"/><circle cx="202" cy="34" r="6"/></svg>',
};

let imageUrl;
const fx = {
  // scene: "scan" (with the screenshot), "radar" or "route"
  work(scene, title, detail = "", file = null) {
    let box = document.getElementById("work");
    if (!box) {
      box = el("div", { id: "work", role: "status" });
      box.innerHTML = '<div class="work-scene"></div><h2></h2><p></p><div class="found-pops"></div>';
      document.body.append(box);
    }
    if (box.dataset.scene !== scene || file) {
      box.dataset.scene = scene;
      box.querySelector(".work-scene").innerHTML = SCENES[scene]();
    }
    if (file) {
      URL.revokeObjectURL(imageUrl);
      imageUrl = URL.createObjectURL(file);
      box.querySelector("img").src = imageUrl;
    }
    box.querySelector("h2").textContent = title;
    box.querySelector("p").textContent = detail;
  },
  pop(text) {
    const pops = document.querySelector("#work .found-pops");
    if (!pops) return;
    pops.append(el("span", { textContent: text }));
    while (pops.childElementCount > 6) pops.firstChild.remove();
  },
  done() {
    document.getElementById("work")?.remove();
    URL.revokeObjectURL(imageUrl);
  },
};
