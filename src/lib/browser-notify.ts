// Notifications navigateur + Web Push PWA + alertes sonores haute fidélité (Web Audio API).
// Fonctionne côté client sur desktop et PWA mobile (iOS 16.4+ / Android).

export function notificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    notificationSupported()
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

export function getNotificationPermission(): NotificationPermission | null {
  return notificationSupported() ? Notification.permission : null;
}

export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none'
    });
    return reg;
  } catch {
    return null;
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | null> {
  if (!notificationSupported()) return null;
  const perm = await Notification.requestPermission();
  if (perm === 'granted') {
    await registerNotificationServiceWorker();
  }
  return perm;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export interface PushSyncResult {
  synced: boolean;
  configured: boolean;
  endpoint?: string;
  reason?: 'unsupported' | 'permission_denied' | 'not_configured' | 'migration_pending' | 'sw_unavailable' | 'error';
  message?: string;
}

/**
 * Enregistre ou synchronise silencieusement l'abonnement Web Push de cet appareil
 * auprès du serveur (`/api/agent/push`).
 */
export async function syncPushSubscription(): Promise<PushSyncResult> {
  if (!pushSupported()) {
    return { synced: false, configured: false, reason: 'unsupported' };
  }
  if (Notification.permission !== 'granted') {
    return { synced: false, configured: false, reason: 'permission_denied' };
  }

  try {
    const statusRes = await fetch('/api/agent/push', { cache: 'no-store' });
    if (!statusRes.ok) {
      return { synced: false, configured: false, reason: 'error' };
    }
    const status = (await statusRes.json()) as {
      configured?: boolean;
      publicKey?: string | null;
      migrationPending?: boolean;
    };

    if (!status.configured || !status.publicKey) {
      return { synced: false, configured: false, reason: 'not_configured' };
    }
    if (status.migrationPending) {
      return { synced: false, configured: true, reason: 'migration_pending' };
    }

    await registerNotificationServiceWorker();
    const reg = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(() => resolve(null), 4000))
    ]);
    if (!reg || !reg.pushManager) {
      return { synced: false, configured: true, reason: 'sw_unavailable' };
    }

    const appKey = urlBase64ToUint8Array(status.publicKey);
    let sub = await reg.pushManager.getSubscription();

    if (!sub) {
      try {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appKey
        });
      } catch (err) {
        // Si une ancienne clé VAPID bloquait la souscription, on tente un renouvellement propre.
        if (err instanceof DOMException && err.name === 'InvalidStateError') {
          const stale = await reg.pushManager.getSubscription();
          if (stale) await stale.unsubscribe().catch(() => {});
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: appKey
          });
        } else {
          throw err;
        }
      }
    }

    const json = sub.toJSON();
    const res = await fetch('/api/agent/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: json.keys
      })
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      return { synced: false, configured: true, reason: 'error', message: j.error };
    }
    return { synced: true, configured: true, endpoint: sub.endpoint };
  } catch (err) {
    return {
      synced: false,
      configured: true,
      reason: 'error',
      message: err instanceof Error ? err.message : undefined
    };
  }
}

export interface PushDeviceStatus {
  configured: boolean;
  deviceCount: number;
  deviceSubscribed: boolean;
  endpoint?: string;
  migrationPending: boolean;
}

export async function getPushDeviceStatus(): Promise<PushDeviceStatus | null> {
  if (typeof window === 'undefined') return null;
  try {
    const res = await fetch('/api/agent/push', { cache: 'no-store' });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      configured?: boolean;
      deviceCount?: number;
      migrationPending?: boolean;
    };
    let endpoint: string | undefined;
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager?.getSubscription().catch(() => null);
      if (sub) endpoint = sub.endpoint;
    }
    return {
      configured: Boolean(j.configured),
      deviceCount: j.deviceCount ?? 0,
      deviceSubscribed: Boolean(endpoint),
      endpoint,
      migrationPending: Boolean(j.migrationPending)
    };
  } catch {
    return null;
  }
}

export async function sendServerPushTest(
  endpoint?: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/agent/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'test', ...(endpoint ? { endpoint } : {}) })
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: res.ok && Boolean(j.ok), error: j.error };
  } catch {
    return { ok: false, error: 'Erreur réseau lors du test push.' };
  }
}

/** Met à jour la pastille numérique sur l'icône de l'application installée (Android / iOS / macOS). */
export function setAppBadgeCount(count: number) {
  if (typeof window === 'undefined') return;
  const safe = Math.max(0, Math.round(count));
  try {
    const nav = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (safe > 0 && typeof nav.setAppBadge === 'function') {
      nav.setAppBadge(safe).catch(() => {});
    } else if (safe === 0 && typeof nav.clearAppBadge === 'function') {
      nav.clearAppBadge().catch(() => {});
    }
  } catch {}
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    try {
      navigator.serviceWorker.controller.postMessage({ type: 'SET_BADGE', count: safe });
    } catch {}
  }
}

let sharedAudioContext: AudioContext | null = null;

function getSharedContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!sharedAudioContext) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        sharedAudioContext = new Ctx();
      }
    }
    if (sharedAudioContext && sharedAudioContext.state === 'suspended') {
      sharedAudioContext.resume().catch(() => {});
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
}

// Déverrouillage automatique au premier geste utilisateur
if (typeof window !== 'undefined') {
  const unlock = () => {
    getSharedContext();
  };
  ['click', 'keydown', 'touchstart', 'pointerdown'].forEach((evt) => {
    window.addEventListener(evt, unlock, { once: true, passive: true });
  });
}

/**
 * Son de notification Agent (Conseiller) :
 * Carillon net, brillant et pro en deux tons montants (E5 659Hz -> B5 987Hz).
 */
export function playAgentNotificationSound() {
  const ctx = getSharedContext();
  if (!ctx) return;

  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;

    [659.25, 987.77].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const start = now + i * 0.11;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.3, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  } catch (err) {
    console.error('[Audio] Erreur lecture carillon agent:', err);
  }
}

/**
 * Son de réponse Visiteur (Widget) :
 * Carillon soyeux et chaleureux en trois notes harmoniques (F5 -> A5 -> C6).
 */
export function playVisitorMessageSound() {
  const ctx = getSharedContext();
  if (!ctx) return;

  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;

    [698.46, 880.0, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const start = now + i * 0.09;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.25, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.22);
    });
  } catch (err) {
    console.error('[Audio] Erreur lecture carillon visiteur:', err);
  }
}

/** Rétrocompatibilité */
export const playNotificationSound = playAgentNotificationSound;

/**
 * Affiche une notification système via `ServiceWorkerRegistration.showNotification`
 * (requis sur Android Chrome et iOS PWA où `new Notification()` lève `Illegal constructor`).
 */
export async function showBrowserNotification(params: {
  title: string;
  body?: string | null;
  url?: string;
  tag?: string;
  onClick?: () => void;
}): Promise<boolean> {
  if (!notificationSupported() || Notification.permission !== 'granted') return false;

  const url = params.url ?? '/inbox';
  const tag = params.tag ?? (params.url ? `luminae:${params.url}` : 'luminae-notification');

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      await registerNotificationServiceWorker();
      const reg = await Promise.race<ServiceWorkerRegistration | null>([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(() => resolve(null), 2000))
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, {
          body: params.body ?? '',
          icon: '/icon-192.png',
          badge: '/notification-badge.png',
          vibrate: [120, 60, 120],
          timestamp: Date.now(),
          tag,
          renotify: true,
          data: { url }
        } as NotificationOptions);
        return true;
      }
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: 'SHOW_NOTIFICATION',
          title: params.title,
          body: params.body ?? '',
          url,
          tag
        });
        return true;
      }
    } catch {}
  }

  try {
    const notif = new Notification(params.title, {
      body: params.body ?? undefined,
      icon: '/icon-192.png',
      tag
    });
    notif.onclick = () => {
      window.focus();
      params.onClick?.();
      notif.close();
    };
    setTimeout(() => notif.close(), 8000);
    return true;
  } catch {
    return false;
  }
}
