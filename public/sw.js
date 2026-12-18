// Orion service worker.
// It exists so Orion can be installed as an app and can say clearly when it is offline.
// The only thing it caches is the offline page, which shows no figures: stale prices or
// portfolio values would be worse than no offline mode (D-026). Pages, data and API
// responses always come from the network.
const OFFLINE_CACHE = "orion-offline-v1";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== OFFLINE_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// Page loads only: if the network fails, show the offline page instead of the browser's error.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(() =>
      caches.match(OFFLINE_URL).then((cached) => cached || Response.error()),
    ),
  );
});

// Alert notifications (C4, D-027). The payload holds only the alert title and level;
// tapping it opens Orion, where the reason and figures sit behind sign-in.
self.addEventListener("push", (event) => {
  let message = { title: "Orion", body: "New alert. Open Orion for details.", url: "/automations", tag: "orion-alert" };
  try {
    if (event.data) message = { ...message, ...event.data.json() };
  } catch {
    // Keep the generic message if the payload is not JSON.
  }
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      icon: "/icon-192.png",
      data: { url: message.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/automations", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (open) return open.navigate(url).then((w) => (w || open).focus());
      return self.clients.openWindow(url);
    }),
  );
});
