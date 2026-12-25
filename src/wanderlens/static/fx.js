"use strict";
// Motion only: the working overlay, confetti and the header scene. No app logic.

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const SCENES = {
  scan: () => '<div class="scan"><img alt=""><i></i></div>',
  radar: () => '<div class="radar"><i></i><i></i><i></i><span>📍</span></div>',
  route: () => '<svg class="route" viewBox="0 0 220 130"><path pathLength="1" d="M18 108 C60 20 92 130 126 66 S182 20 202 34"/>' +
    '<circle cx="18" cy="108" r="8"/><circle cx="126" cy="66" r="8"/><circle cx="202" cy="34" r="8"/></svg>',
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
  confetti() {
    if (calm()) return;
    const colors = ["#ff5c8a", "#ffb347", "#7cf5d0", "#8ab4ff", "#c792ff"];
    const box = el("div", { className: "confetti", ariaHidden: "true" },
      ...Array.from({ length: 70 }, (_, i) => {
        const bit = el("i");
        bit.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};` +
          `animation-delay:${Math.random() * 0.5}s;animation-duration:${1.6 + Math.random() * 1.4}s;--drift:${(Math.random() - 0.5) * 160}px`;
        return bit;
      }));
    document.body.append(box);
    setTimeout(() => box.remove(), 3600);
  },
};

// A dotted flight path with a plane on it, behind every header.
for (const hero of document.querySelectorAll(".hero")) {
  const plane = calm() ? "" : '<text font-size="17" dy="6" text-anchor="middle">✈️<animateMotion dur="9s" repeatCount="indefinite" rotate="auto">' +
    '<mpath href="#flight"/></animateMotion></text>';
  const first = !document.getElementById("flight");
  hero.insertAdjacentHTML("afterbegin", `<svg class="sky" viewBox="0 0 400 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <path ${first ? 'id="flight"' : ""} d="M-30 30 C90 -8 210 44 430 6"/>${plane}</svg>`);
}
