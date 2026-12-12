'use strict';
// Cambia también el archivo principal para que las instalaciones anteriores
// detecten esta entrega, además de las diferencias en el manifiesto importado.
const WORKER_RELEASE = 'duel-animation-timeouts-2026-12-12';
importScripts('./precache-manifest.js');
const PREFIX = 'aethelgate-offline-';
const CACHE = PREFIX + self.AETHELGATE_VERSION;
const localURL = path => new URL(path, self.registration.scope).href;
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const urls = self.AETHELGATE_ASSETS.map(localURL);
    const batchSize = 8;
    for (let start = 0; start < urls.length; start += batchSize) {
      await Promise.all(urls.slice(start, start + batchSize).map(async address => {
        // Una versión nueva debe descargar sus archivos aunque el navegador
        // o el CDN aún tengan una respuesta reciente para la URL habitual.
        const versioned = new URL(address);
        versioned.searchParams.set('aethelgate', self.AETHELGATE_VERSION);
        const response = await fetch(versioned, { cache: 'reload' });
        if (!response.ok) throw new Error(`No se pudo actualizar ${versioned.pathname}`);
        await cache.put(address, response);
      }));
    }
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type === 'APPLY_UPDATE') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url), scope = new URL(self.registration.scope);
  if (event.request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname) || url.pathname.startsWith('/api/') || url.pathname === '/ws') return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (event.request.mode === 'navigate') return (await cache.match(localURL('./index.html'))) || fetch(event.request);
    return (await cache.match(event.request, { ignoreSearch: true })) || fetch(event.request);
  })());
});
