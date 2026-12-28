// Network first, so updates arrive at once; the cached copy opens the app offline.
// Map tiles are deliberately not cached (OpenStreetMap tile policy forbids prefetch).
const CACHE = "wanderlens-v57";
const SHELL = ["/", "/static/app.css", "/static/core.js", "/static/icons.js", "/static/fx.js", "/static/photos.js", "/static/help.js", "/static/go.js", "/static/home.js", "/static/ideas.json", "/static/logo.svg", "/static/welcome.jpg", "/static/guides/new-york.json", "/static/guides/emergency.json", "/static/guides/season-new-york.json", "/static/guides/season-india.json", "/static/ticket.js", "/static/show.js", "/static/itinerary.js", "/static/arrive.js", "/static/walk.js", "/static/today.js", "/static/lens.js", "/static/safety.js", "/static/movie.js", "/static/walkmap.js", "/static/fonts/jakarta.ttf", "/static/import.js", "/static/plan.js", "/static/tour.js", "/static/backup.js", "/static/ask.js", "/static/account.js", "/static/pdf.js", "/static/editor.js", "/static/agenda.js", "/static/helper.js", "/static/voice.js", "/static/lost.js", "/static/simple.js", "/static/around.js", "/static/opener.js", "/static/welcome.jpg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

// only this version's files are kept, so an old copy is never mixed in
self.addEventListener("activate", (event) => event.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== LIBS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim())
));

const LIBS = "wanderlens-libs"; // map and PDF code, by exact version, so it never changes
const kept = (request) => caches.open(CACHE).then((c) => c.match(request, { ignoreSearch: request.mode === "navigate" }));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (/^(unpkg\.com|cdn\.jsdelivr\.net)$/.test(url.hostname)) {
    event.respondWith(caches.open(LIBS).then(async (c) => (await c.match(event.request))
      ?? fetch(event.request).then((response) => { if (response.ok) c.put(event.request, response.clone()); return response; })));
    return;
  }
  // answers about you are never cached: the next person to sign in here must not get them
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  const fresh = fetch(event.request).then((response) => {
    const copy = response.clone();
    if (response.ok) event.waitUntil(caches.open(CACHE).then((c) => c.put(event.request, copy)));
    return response;
  });
  // a sleeping server takes a minute to answer: after a moment the phone's copy opens instead
  const slow = new Promise((done) => setTimeout(done, 3000)).then(() => kept(event.request));
  event.respondWith(Promise.race([fresh, slow]).then((response) => response ?? fresh).catch(() => kept(event.request)));
  event.waitUntil(fresh.catch(() => {}));
});
