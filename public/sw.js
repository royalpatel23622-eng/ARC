const CACHE_NAME = 'arc-shell-v2';
const SHELL_ASSETS = [
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/badge-96.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/'))) {
          const cloned = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, cloned));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        return new Response('Offline — reconnect to sync with ARC.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
  );
});

function sanitizeSwTargetUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '/briefings';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/briefings';
  }
  return trimmed;
}

self.addEventListener('push', (event) => {
  let payload = {
    title: 'ARC Briefing Ready',
    body: 'Open ARC to review your latest briefing.',
    targetUrl: '/briefings',
    tag: 'arc-briefing',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : payload.title,
          body: typeof parsed.body === 'string' && parsed.body.trim() ? parsed.body.trim() : payload.body,
          targetUrl: sanitizeSwTargetUrl(parsed.targetUrl),
          tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag.trim() : payload.tag,
        };
      }
    } catch {
      const text = event.data.text();
      if (text && text.trim()) {
        payload.body = text.trim().slice(0, 180);
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png?v=2',
      badge: '/icons/badge-96.png?v=2',
      tag: payload.tag,
      renotify: true,
      data: {
        targetUrl: payload.targetUrl,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = sanitizeSwTargetUrl(event.notification.data?.targetUrl);
  const fullTargetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        for (const client of windowClients) {
          if (client.url.startsWith(self.location.origin)) {
            await client.focus();
            if ('navigate' in client && typeof client.navigate === 'function') {
              try {
                await client.navigate(fullTargetUrl);
                return;
              } catch {
                // Fallback to postMessage if navigate fails
              }
            }
            client.postMessage({ type: 'ARC_NAVIGATE', targetUrl: targetPath });
            return;
          }
        }
        if (self.clients.openWindow) {
          await self.clients.openWindow(fullTargetUrl);
        }
      })
  );
});
