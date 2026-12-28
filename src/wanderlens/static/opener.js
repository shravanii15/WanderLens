"use strict";
// The first visit: a welcome page, then sign-in, then the tour.

function openOpener() {
  const panel = el("div", { className: "opener-panel" });
  const box = el("div", { id: "opener" }, panel);
  const tour = () => { afterSignIn = null; box.remove(); openTour(); };
  const signIn = (mode) => {
    box.classList.add("form");
    const skip = el("button", { className: "text-button", textContent: "Continue without an account" });
    skip.onclick = tour;
    panel.replaceChildren(signInCard(mode), skip);
  };
  // once signed in: the recovery code if it is a new account, then the tour
  afterSignIn = (me) => {
    if (!me.recovery_code) return tour();
    const done = el("button", { textContent: "I saved it" });
    done.onclick = tour;
    panel.replaceChildren(codeCard(me.recovery_code), done);
  };
  const start = el("button", { textContent: "Get started" });
  start.onclick = () => signIn("register");
  const back = el("button", { className: "ghost", textContent: "I already have an account" });
  back.onclick = () => signIn("login");
  panel.replaceChildren(el("p", { className: "brand" }, el("img", { src: "/static/logo.svg", alt: "" }), "Wander", el("i", { textContent: "Lens" })),
    el("h1", { textContent: "Every day out, sorted." }),
    el("p", { textContent: "Plan a trip, find your way, and never wonder what is nearby." }), start, back);
  document.body.append(box);
}
