// Orion service worker.
// It exists so Orion can be installed as an app. It deliberately caches nothing:
// stale prices or portfolio values would be worse than no offline mode.
// Offline caching, if ever wanted, needs a recorded decision first.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
