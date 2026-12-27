/* eslint-disable no-restricted-globals */

const CACHE_VERSION = "crimson-arena-admin-v2";
const STATIC_CACHE = `${CACHE_VERSION}-static`;

const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/offline.html",
  "/manifest.json",
  "/favicon.ico",
  "/pwa-192x192.png",
  "/pwa-512x512.png",
  "/pwa-maskable-512x512.png",
  "/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return Promise.all(
        PRECACHE_URLS.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => null)
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;

  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }

  if (data.type === "CLEAR_ALL_CACHES") {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

const isBypassRequest = (request) => {
  if (request.method !== "GET") {
    return true;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return true;
  }

  // Never cache cross-origin API calls (Render backends, external image hosts, fonts, etc.)
  if (url.origin !== self.location.origin) {
    return true;
  }

  // Never cache API, admin endpoints, dev proxies, or auth-carrying requests
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/admin/") ||
    url.pathname.startsWith("/__ca_proxy/") ||
    request.headers.has("Authorization")
  ) {
    return true;
  }

  return false;
};

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (isBypassRequest(request)) {
    return;
  }

  // Navigation requests: network-first with offline.html fallback
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          return response;
        })
        .catch(async () => {
          const cachedOffline = await caches.match("/offline.html");
          if (cachedOffline) return cachedOffline;
          const cachedShell = await caches.match("/index.html");
          return cachedShell || Response.error();
        })
    );
    return;
  }

  // Same-origin static assets (JS/CSS bundles, icons, manifest)
  const url = new URL(request.url);
  const isStaticAsset =
    url.pathname.startsWith("/static/") ||
    /\.(?:js|css|png|jpg|jpeg|svg|ico|webp|woff2?|json)$/i.test(url.pathname);

  if (isStaticAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.status === 200 && response.type === "basic") {
              const copy = response.clone();
              caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached);

        return cached || networkFetch;
      })
    );
  }
});
