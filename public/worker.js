// Cache only the static shell. API data must never be replayed as a fresh response.
const version = "snowday-shell-24";
const paths = ["/", "/app.js", "/sky.mjs", "/conditions.mjs", "/road-map.mjs", "/crawl.mjs", "/lab.mjs", "/style.css"];
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const shell = await caches.open(version);
      await shell.addAll(paths);
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith("snowday-shell-") && key !== version)
          await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const u = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    u.searchParams.has("tv") ||
    u.origin !== self.location.origin ||
    !paths.includes(u.pathname)
  )
    return;
  event.respondWith(
    (async () => {
      const shell = await caches.open(version);
      try {
        const r = await fetch(event.request);
        if (r.ok) await shell.put(u.pathname, r.clone());
        return r;
      } catch {
        return (await shell.match(u.pathname)) || Response.error();
      }
    })(),
  );
});
