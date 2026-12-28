// Network first, so updates arrive at once; the cached copy opens the app offline.
// Map tiles are deliberately not cached (OpenStreetMap tile policy forbids prefetch).
const CACHE = "wanderlens-v48";
const SHELL = ["/", "/static/app.css", "/static/core.js", "/static/icons.js", "/static/fx.js", "/static/photos.js", "/static/help.js", "/static/go.js", "/static/home.js", "/static/ideas.json", "/static/logo.svg", "/static/welcome.jpg", "/static/guides/new-york.json", "/static/guides/emergency.json", "/static/guides/season-new-york.json", "/static/guides/season-india.json", "/static/ticket.js", "/static/show.js", "/static/itinerary.js", "/static/arrive.js", "/static/walk.js", "/static/today.js", "/static/lens.js", "/static/safety.js", "/static/movie.js", "/static/walkmap.js", "/static/fonts/jakarta.ttf", "/static/import.js", "/static/plan.js", "/static/tour.js", "/static/backup.js", "/static/ask.js", "/static/account.js", "/static/pdf.js", "/static/editor.js", "/static/agenda.js", "/static/voice.js", "/static/simple.js", "/static/around.js", "/static/opener.js", "/static/welcome.jpg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // answers about you are never cached: the next person to sign in here must not get them
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        if (response.ok) caches.open(CACHE).then((c) => c.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
