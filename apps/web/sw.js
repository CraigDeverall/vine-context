// Makes the app installable and lets it open with no network: the page's own
// files are kept in a cache as they are fetched, and the network is tried
// first, so a new version is used as soon as it is published. Nothing from
// another address is touched (the models, the relays, a model server), and
// nothing the app keeps (contexts, chats, keys) passes through here: those
// are in OPFS, IndexedDB and localStorage.
const CACHE = "vine-app-v1";
const SHELL = ["./", "./index.html", "./app.js", "./app.css", "./worker.js", "./favicon.svg", "./manifest.webmanifest", "./icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.includes("/test/")) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          void caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(req, { ignoreSearch: true })) ?? (req.mode === "navigate" ? caches.match("./index.html") : Response.error())),
  );
});
