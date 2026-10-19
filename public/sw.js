/**
 * Luminae — Service Worker pour Notifications Web Push & Bureau persistantes (Agent Inbox).
 * Permet d'alerter les conseillers d'une escalade ou d'un nouveau message client
 * même lorsque l'onglet de l'application est en arrière-plan ou réduit.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Luminae · Nouveau message',
    body: 'Un visiteur attend votre réponse dans la boîte de réception.',
    url: '/inbox',
    tag: 'luminae-push'
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: parsed.url || (parsed.conversationId ? `/inbox/${parsed.conversationId}` : '/inbox'),
        tag: parsed.tag || (parsed.conversationId ? `luminae-conv-${parsed.conversationId}` : 'luminae-push')
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url }
    })
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'SHOW_NOTIFICATION') return;

  const title = data.title || 'Luminae · Boîte de réception';
  const body = data.body || '';
  const url = data.url || '/inbox';
  const tag = data.tag || 'luminae-notification';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      renotify: true,
      data: { url }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/inbox';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl) {
            try {
              client.navigate(targetUrl);
            } catch {}
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
