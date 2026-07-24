// Minimal offline cache: cache-first for same-origin GETs, network fallback.
// /api/* and /collab are deliberately never cached — they are live server state, and a
// cache-first hit would pin the first response forever with no way to invalidate it.
const CACHE = 'deckcode-v2'
const LIVE = /^\/(api|collab)\b/

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
)
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return
  const url = new URL(e.request.url)
  if (url.origin !== location.origin || LIVE.test(url.pathname)) return
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request)
      if (hit) return hit
      try {
        const res = await fetch(e.request)
        if (res.ok) c.put(e.request, res.clone())
        return res
      } catch {
        return hit || Response.error()
      }
    }),
  )
})
