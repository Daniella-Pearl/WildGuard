const CACHE = "wildguard-shell-v16";
const SHELL = ["/", "/styles.css", "/app.js?v=16", "/manifest.json", "/icon.svg", "/image.png", "/offline.html"];
self.addEventListener("install", (e) =>
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(Promise.all([
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
        ),
      ),
    self.clients.claim(),
  ])),
);
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.pathname.startsWith("/api/")) return;
  const fallback = e.request.mode === "navigate"
    ? caches.match(e.request).then((r) => r || caches.match("/offline.html") || caches.match("/"))
    : caches.match(e.request);
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok && e.request.method === "GET") {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return r;
      })
      .catch(() => fallback),
  );
});
