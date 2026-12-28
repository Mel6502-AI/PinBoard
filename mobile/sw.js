// Generated from an allowlist. Only the public phone app belongs in this
// cache. A class link, student response or API request never enters it.
const prefix = "pinboard-phone-";
const version = prefix + "__REVISION__";
const shell = __SHELL__.map(path => new URL(path, self.registration.scope).href);
self.addEventListener("install", event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(shell)));
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== version);
    await Promise.all(old.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !shell.includes(request.url)) return;
  event.respondWith(caches.open(version).then(async cache => (await cache.match(request)) || fetch(request)));
});
