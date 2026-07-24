// Minimal offline cache: cache-first for same-origin GETs, network fallback.
const CACHE = 'deckcode-v1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request)
      if (hit) return hit
      try {
        const res = await fetch(e.request)
        if (res.ok && new URL(e.request.url).origin === location.origin) c.put(e.request, res.clone())
        return res
      } catch {
        return hit || Response.error()
      }
    }),
  )
})
