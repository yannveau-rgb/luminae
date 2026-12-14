'use client';

/**
 * Installation de Luminae comme application (PWA) sur ordinateur, tablette et téléphone :
 * - Store partagé (écoute unique de `beforeinstallprompt`, `appinstalled` et enregistrement `/sw.js`)
 * - `PwaInstallBanner` : bandeau discret sur mobile
 * - `PwaInstallButton` : petit bouton d'installation disponible sur ordinateur, tablette et mobile
 *   (déclenche l'invite native en 1 clic quand Chrome/Edge la propose, sinon affiche un guide rapide 2 étapes)
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Icon } from '@/components/icons';
import { BotOrb } from '@/components/widget/parts';
import { cn } from '@/lib/utils';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type DevicePlatform = 'ios' | 'macos-safari' | 'android' | 'desktop';

interface PwaSnapshot {
  mounted: boolean;
  isInstalled: boolean;
  canPrompt: boolean;
  platform: DevicePlatform;
  dismissed: boolean;
}

const DISMISS_KEY = 'luminae:pwa-dismissed';

const SERVER_SNAPSHOT: PwaSnapshot = {
  mounted: false,
  isInstalled: false,
  canPrompt: false,
  platform: 'desktop',
  dismissed: false
};

let snapshot: PwaSnapshot = SERVER_SNAPSHOT;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let listenersInitialized = false;
const subscribers = new Set<() => void>();

function emitSnapshot(next: PwaSnapshot) {
  snapshot = next;
  for (const fn of subscribers) fn();
}

function detectPlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) return 'android';
  if (/Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua)) {
    return 'macos-safari';
  }
  return 'desktop';
}

function checkStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function ensureClientListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
  }

  let savedDismissed = false;
  try {
    savedDismissed = localStorage.getItem(DISMISS_KEY) === '1';
  } catch {}

  const platform = detectPlatform();
  const initialInstalled = checkStandalone();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emitSnapshot({
      ...snapshot,
      mounted: true,
      canPrompt: true
    });
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {}
    emitSnapshot({
      ...snapshot,
      mounted: true,
      isInstalled: true,
      canPrompt: false,
      dismissed: true
    });
  });

  const mql = window.matchMedia('(display-mode: standalone)');
  const onDisplayChange = (ev: MediaQueryListEvent) => {
    if (ev.matches) {
      deferredPrompt = null;
      emitSnapshot({
        ...snapshot,
        mounted: true,
        isInstalled: true,
        canPrompt: false
      });
    }
  };
  mql.addEventListener?.('change', onDisplayChange);

  queueMicrotask(() => {
    emitSnapshot({
      mounted: true,
      isInstalled: initialInstalled,
      canPrompt: Boolean(deferredPrompt),
      platform,
      dismissed: savedDismissed
    });
  });
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb);
  ensureClientListeners();
  return () => {
    subscribers.delete(cb);
  };
}

function usePwaInstallState(): PwaSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => SERVER_SNAPSHOT);
}

async function triggerNativeInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  emitSnapshot({ ...snapshot, canPrompt: false });
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      try {
        localStorage.setItem(DISMISS_KEY, '1');
      } catch {}
      emitSnapshot({ ...snapshot, isInstalled: true, canPrompt: false, dismissed: true });
    }
    return choice.outcome;
  } catch {
    return 'dismissed';
  }
}

function dismissBanner() {
  try {
    localStorage.setItem(DISMISS_KEY, '1');
  } catch {}
  emitSnapshot({ ...snapshot, dismissed: true });
}

export function PwaInstallBanner() {
  const { mounted, isInstalled, canPrompt, platform, dismissed } = usePwaInstallState();
  const showIosTip = platform === 'ios';

  if (!mounted || isInstalled || dismissed || (!canPrompt && !showIosTip)) return null;

  return (
    <div className="flex items-center justify-between gap-2 border-b border-lagoon-200 bg-lagoon-50 px-3 py-2 text-2xs text-lagoon-700 md:hidden">
      <div className="min-w-0 flex-1">
        {canPrompt ? (
          <span className="font-medium">Installez Luminae sur votre téléphone pour répondre plus vite.</span>
        ) : (
          <span className="font-medium">
            App mobile iPhone : appuyez sur <strong>Partager</strong> puis <strong>Sur l’écran d’accueil</strong>.
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {canPrompt && (
          <button
            type="button"
            onClick={() => void triggerNativeInstall()}
            className="rounded-lg bg-lagoon-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-lagoon-700"
          >
            Installer
          </button>
        )}
        <button
          type="button"
          onClick={dismissBanner}
          aria-label="Fermer"
          className="flex h-6 w-6 items-center justify-center rounded text-lagoon-600 hover:bg-lagoon-100"
        >
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function PwaInstallButton({
  variant = 'header',
  collapsed = false
}: {
  variant?: 'header' | 'sidebar';
  collapsed?: boolean;
}) {
  const { mounted, isInstalled, canPrompt, platform } = usePwaInstallState();
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    if (!guideOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGuideOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [guideOpen]);

  // Masqué tant que non monté ou si l'application est déjà lancée en mode installé (`standalone`).
  if (!mounted || isInstalled) return null;

  async function handleClick() {
    if (canPrompt) {
      const outcome = await triggerNativeInstall();
      if (outcome !== 'unavailable') return;
    }
    setGuideOpen(true);
  }

  const instructions =
    platform === 'ios'
      ? {
          title: 'Installer sur iPhone / iPad',
          steps: [
            'Appuyez sur le bouton Partager (icône carré avec flèche vers le haut) dans Safari.',
            'Sélectionnez « Sur l’écran d’accueil » puis confirmez avec « Ajouter ».'
          ]
        }
      : platform === 'macos-safari'
        ? {
            title: 'Installer sur Mac (Safari)',
            steps: [
              'Ouvrez le menu « Fichier » dans la barre supérieure de Safari (ou le bouton Partager).',
              'Cliquez sur « Ajouter au Dock… » pour lancer Luminae comme une application.'
            ]
          }
        : platform === 'android'
          ? {
              title: 'Installer sur Android',
              steps: [
                'Ouvrez le menu ⋮ de votre navigateur en haut à droite.',
                'Appuyez sur « Installer l’application » ou « Ajouter à l’écran d’accueil ».'
              ]
            }
          : {
              title: 'Installer sur ordinateur',
              steps: [
                'Dans Chrome ou Edge, cliquez sur l’icône d’installation à droite de la barre d’adresse (ou via le menu ⋮ → Caster, enregistrer et partager).',
                'Choisissez « Installer Luminae » pour ouvrir la boîte de réception dans sa propre fenêtre.'
              ]
            };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          title="Installer Luminae comme application (ordinateur, tablette ou téléphone)"
          aria-label="Installer l’application Luminae"
          className={cn(
            'flex h-7 w-full items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-2 text-2xs font-medium text-mist-300 transition-colors hover:bg-white/10 hover:text-white',
            collapsed && 'md:justify-center md:px-0'
          )}
        >
          <Icon name="download" className="h-3.5 w-3.5 shrink-0 text-aurora-300" />
          {!collapsed && <span className="truncate">Installer l’application</span>}
          {!collapsed && canPrompt && (
            <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-aurora-400" aria-hidden />
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          title="Installer Luminae comme application"
          aria-label="Installer l’application Luminae"
          className="relative flex h-9 w-9 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-mist-100 hover:text-ink"
        >
          <Icon name="download" />
          {canPrompt && (
            <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-lagoon-500 ring-2 ring-white" aria-hidden />
          )}
        </button>
      )}

      {guideOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-950/50 p-4 backdrop-blur-sm animate-fade-in"
          onClick={() => setGuideOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-mist-300 bg-white p-5 text-ink shadow-panel animate-pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <BotOrb size={40} glow={false} />
                <div>
                  <h2 id="pwa-install-guide-title" className="font-display text-sm font-semibold text-ink">
                    {instructions.title}
                  </h2>
                  <p className="text-2xs text-ink-500">Accès direct &amp; notifications en temps réel</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Fermer"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-mist-100 hover:text-ink"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            <ol className="mt-4 space-y-2.5 text-xs leading-relaxed text-ink-700">
              {instructions.steps.map((step, i) => (
                <li key={i} className="flex items-start gap-2.5 rounded-xl border border-mist-200 bg-mist-50/70 p-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lagoon-600 text-[11px] font-bold text-white">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="rounded-xl bg-lagoon-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-lagoon-700"
              >
                Compris
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
