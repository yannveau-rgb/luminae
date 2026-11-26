'use client';

/**
 * Bandeau discret d'installation PWA sur mobile (Android / iOS) :
 * - Enregistre automatiquement le Service Worker `/sw.js` au chargement
 * - Capture `beforeinstallprompt` sur Android/Chrome pour installer en 1 tap
 * - Affiche l'astuce 1-ligne « Partager → Sur l'écran d'accueil » sur iPhone/Safari
 * - Se masque définitivement une fois installé (`display-mode: standalone`) ou fermé
 */

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'luminae:pwa-dismissed';

export function PwaInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    }

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (isStandalone) return;

    try {
      if (localStorage.getItem(DISMISS_KEY) === '1') return;
    } catch {}

    const ua = navigator.userAgent || '';
    const isIos = /iPhone|iPad|iPod/i.test(ua) && /Safari/i.test(ua) && !/CriOS|FxiOS/i.test(ua);
    if (isIos) {
      setShowIosTip(true);
      setDismissed(false);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setDismissed(false);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  if (dismissed || (!deferredPrompt && !showIosTip)) return null;

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {}
  }

  async function install() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      dismiss();
    }
    setDeferredPrompt(null);
  }

  return (
    <div className="flex items-center justify-between gap-2 border-b border-lagoon-200 bg-lagoon-50 px-3 py-2 text-2xs text-lagoon-700 md:hidden">
      <div className="min-w-0 flex-1">
        {deferredPrompt ? (
          <span className="font-medium">Installez Luminae sur votre téléphone pour répondre plus vite.</span>
        ) : (
          <span className="font-medium">
            App mobile iPhone : appuyez sur <strong>Partager</strong> puis <strong>Sur l’écran d’accueil</strong>.
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {deferredPrompt && (
          <button
            type="button"
            onClick={install}
            className="rounded-lg bg-lagoon-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-lagoon-500"
          >
            Installer
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          aria-label="Fermer"
          className="flex h-6 w-6 items-center justify-center rounded text-lagoon-600 hover:bg-lagoon-100"
        >
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
