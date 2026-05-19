// ── NYC Guide PWA — Service Worker ──
const CACHE_NAME = 'nyc-guide-v1';

// Tout ce qu'on met en cache au premier chargement
const PRECACHE = [
  './index.html',
  './manifest.json',
  // Leaflet CSS + JS (servis depuis CDN, on les intercepte)
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  // Google Fonts
  'https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,700;0,900;1,400&family=DM+Sans:wght@300;400;500&family=DM+Mono:wght@400;500&display=swap',
];

// Tuiles de carte CartoDB — on les met en cache dynamiquement
const TILE_CACHE = 'nyc-tiles-v1';
const TILE_MAX = 500; // max tuiles stockées

// ── INSTALL : précache des ressources critiques ──
self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return Promise.allSettled(
        PRECACHE.map(url =>
          cache.add(url).catch(e => console.warn('[SW] Failed to cache:', url, e))
        )
      );
    })
  );
});

// ── ACTIVATE : nettoyage des anciens caches ──
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== CACHE_NAME && k !== TILE_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ── FETCH : stratégie selon le type de ressource ──
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // 1. Tuiles de carte → Cache first, puis réseau, puis fallback SVG
  if (url.hostname.includes('cartocdn') || url.hostname.includes('basemaps')) {
    event.respondWith(tileStrategy(event.request));
    return;
  }

  // 2. Fichiers locaux (index.html, manifest) → Cache first
  if (url.origin === self.location.origin || event.request.url.startsWith(self.registration.scope)) {
    event.respondWith(
      caches.match(event.request).then(cached => {
        if (cached) return cached;
        return fetch(event.request).then(response => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
          }
          return response;
        }).catch(() => caches.match('./index.html'));
      })
    );
    return;
  }

  // 3. Fonts & Leaflet (CDN) → Cache first, network fallback
  if (
    url.hostname.includes('fonts.googleapis') ||
    url.hostname.includes('fonts.gstatic') ||
    url.hostname.includes('unpkg.com')
  ) {
    event.respondWith(
      caches.match(event.request).then(cached => {
        if (cached) return cached;
        return fetch(event.request).then(response => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
          }
          return response;
        }).catch(() => new Response('', { status: 503 }));
      })
    );
    return;
  }

  // 4. Tout le reste → réseau avec fallback cache
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// ── Stratégie spéciale tuiles carte ──
async function tileStrategy(request) {
  const cache = await caches.open(TILE_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && response.status === 200) {
      // Limiter la taille du cache tuiles
      const keys = await cache.keys();
      if (keys.length >= TILE_MAX) {
        await cache.delete(keys[0]);
      }
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // Hors ligne sans tuile en cache → retourner un SVG gris neutre
    return new Response(
      `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
        <rect width="256" height="256" fill="#e8e4dc"/>
        <text x="128" y="132" text-anchor="middle" fill="#aaa" font-size="12" font-family="sans-serif">Carte hors ligne</text>
      </svg>`,
      { headers: { 'Content-Type': 'image/svg+xml' } }
    );
  }
}
