/* The production build injects an exact, revisioned list of core assets. */
const BUILD = /* shell build */ null;
const SHELL_PREFIX = 'vidlyrics-shell-v2-';
const SHELL = SHELL_PREFIX + (BUILD?.revision ?? 'dev');
const LEGACY_SHELL = new Set(['vidlyrics-v1-nav', 'vidlyrics-v1-static']);

self.addEventListener('install', event => {
  if (!BUILD) return;
  // No forced skipWaiting on updates: old open tabs keep their working chunk graph.
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    try {
      // addAll commits the complete set, or none. Revalidate mutable app URLs.
      await cache.addAll(BUILD.resources.map(path => new Request(path, { cache: 'reload' })));
      // An SPA fallback must not accidentally be cached as a JS/CSS chunk.
      for (const path of BUILD.resources) {
        if (path === '/index.html') continue;
        const response = await cache.match(path);
        if (!response || (response.headers.get('content-type') ?? '').startsWith('text/html')) throw new Error('Invalid offline resource.');
      }
    } catch (error) {
      await caches.delete(SHELL);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  if (!BUILD) return;
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name !== SHELL && (name.startsWith(SHELL_PREFIX) || LEGACY_SHELL.has(name))).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (!event.ports[0] || event.data?.type !== 'VIDLYRICS_CHECK_SHELL') return;
  event.waitUntil((async () => {
    let ready = false;
    if (BUILD && await caches.has(SHELL)) {
      const cache = await caches.open(SHELL);
      const entries = await Promise.all(BUILD.resources.map(path => cache.match(path)));
      ready = entries.every(response => response?.ok);
    }
    event.ports[0].postMessage({ ready });
  })());
});

self.addEventListener('fetch', event => {
  if (!BUILD) return;
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || /^\/(?:api|models)(\/|$)/.test(url.pathname)) return;
  if (request.mode === 'navigate' && /^(?:\/|\/app\/?|\/guide\/?|\/support\/?|\/legal\/[^/]+)$/.test(url.pathname)) {
    event.respondWith(fetch(request).catch(async () => (await (await caches.open(SHELL)).match('/index.html')) ?? Response.error()));
    return;
  }
  if (!url.pathname.startsWith('/assets/') && !BUILD.resources.includes(url.pathname)) return;
  // Cache on use for the rest of the runtime (not the model weights). Hold the
  // worker open for write-back without delaying the live response.
  let write;
  const response = (async () => {
    let cache;
    try {
      cache = await caches.open(SHELL);
      // Static, same-origin files are identical across request modes. A CDN
      // can add Vary: Origin even though only its CORS header varies.
      const cached = await cache.match(request, { ignoreVary: true });
      if (cached) return cached;
    } catch { /* Cache Storage can be disabled; continue online. */ }
    const live = await fetch(request);
    if (cache && live.ok && (live.headers.get('content-type') ?? '').indexOf('text/html') !== 0) {
      write = cache.put(request, live.clone()).catch(() => undefined);
    }
    return live;
  })();
  event.respondWith(response);
  event.waitUntil(response.then(() => write, () => undefined));
});
