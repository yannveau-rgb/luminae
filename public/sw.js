/**
 * Luminae — Service Worker PWA + Notifications Web Push mobiles & bureau.
 *
 * Points critiques pour iOS 16.4+ / Android Chrome :
 *  - Pas de listener `fetch` no-op (évite le ralentissement et l'avertissement Chrome).
 *  - Dans `push`, toujours appeler `self.registration.showNotification(...)` dans
 *    `event.waitUntil(...)` sous peine de révocation de l'abonnement par Apple/Chrome.
 *  - Dans `notificationclick`, router en SPA vers une fenêtre déjà ouverte si possible,
 *    sinon ouvrir l'URL cible via `clients.openWindow`.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function safeTargetPath(raw) {
  if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//')) {
    return raw;
  }
  return '/inbox';
}

async function applyAppBadge(count) {
  if (typeof count !== 'number' || !self.navigator) return;
  try {
    if (count > 0 && 'setAppBadge' in self.navigator) {
      await self.navigator.setAppBadge(count);
    } else if (count <= 0 && 'clearAppBadge' in self.navigator) {
      await self.navigator.clearAppBadge();
    }
  } catch {}
}

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Luminae · Nouveau message',
    body: 'Un correspondant attend votre réponse dans la boîte de réception.',
    url: '/inbox',
    tag: 'luminae-push',
    conversationId: null,
    badgeCount: undefined
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      const targetUrl = safeTargetPath(
        parsed.url || (parsed.conversationId ? `/inbox/${parsed.conversationId}` : '/inbox')
      );
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: targetUrl,
        tag: parsed.tag || (parsed.conversationId ? `luminae-conv-${parsed.conversationId}` : 'luminae-push'),
        conversationId: typeof parsed.conversationId === 'string' ? parsed.conversationId : null,
        badgeCount: typeof parsed.badgeCount === 'number' ? parsed.badgeCount : undefined
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    Promise.all([
      applyAppBadge(payload.badgeCount),
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: '/icon-192.png',
        badge: '/notification-badge.png',
        vibrate: [120, 60, 120],
        timestamp: Date.now(),
        tag: payload.tag,
        renotify: true,
        actions: [{ action: 'open', title: 'Ouvrir' }],
        data: { url: payload.url }
      }),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((windowClients) => {
          for (const client of windowClients) {
            try {
              client.postMessage({ type: 'LUMINAE_PUSH_RECEIVED', payload });
            } catch {}
          }
        })
        .catch(() => {})
    ])
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'SET_BADGE') {
    event.waitUntil(applyAppBadge(data.count));
    return;
  }

  if (data.type !== 'SHOW_NOTIFICATION') return;

  const title = data.title || 'Luminae · Boîte de réception';
  const body = data.body || '';
  const url = safeTargetPath(data.url);
  const tag = data.tag || 'luminae-notification';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/notification-badge.png',
      vibrate: [120, 60, 120],
      timestamp: Date.now(),
      tag,
      renotify: true,
      actions: [{ action: 'open', title: 'Ouvrir' }],
      data: { url }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = safeTargetPath(event.notification.data && event.notification.data.url);
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windowClients) => {
      const sameOrigin = windowClients.find((c) => c.url && c.url.startsWith(self.location.origin));
      if (sameOrigin) {
        try {
          if ('focus' in sameOrigin) await sameOrigin.focus();
          const inShell =
            sameOrigin.url.startsWith(`${self.location.origin}/inbox`) ||
            sameOrigin.url.startsWith(`${self.location.origin}/admin`);
          if (inShell) {
            sameOrigin.postMessage({ type: 'LUMINAE_NAVIGATE', url: targetPath });
            return;
          }
          if ('navigate' in sameOrigin) {
            await sameOrigin.navigate(targetUrl);
            return;
          }
        } catch {}
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
