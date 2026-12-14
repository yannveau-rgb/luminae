'use client';

/**
 * Barrière de sécurité d'erreur client (Error Boundary) pour l'espace de conversation.
 * Capture toute exception non gérée et offre une reprise immédiate sans crash global.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/icons';

export default function ConversationErrorBoundary({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);

  useEffect(() => {
    console.error('[Luminae] Erreur client interceptée dans /inbox/[id] :', error);
  }, [error]);

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center bg-mist p-6 text-center">
      <div className="w-full max-w-md rounded-3xl border border-mist-300 bg-white p-8 shadow-panel animate-fade-in">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-coral-50 border border-coral-300 text-coral-600 shadow-sm">
          <Icon name="alert" className="h-7 w-7" />
        </div>

        <h2 className="mt-4 font-display text-lg font-bold text-ink">
          Impossible d’afficher cette conversation
        </h2>

        <p className="mt-2 text-xs leading-relaxed text-ink-500">
          Une anomalie passagère est survenue lors du rendu de l’espace de travail.
          Vos données et messages sont en sécurité.
        </p>

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={() => reset()}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-lagoon-600 px-4 py-2.5 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700 active:scale-95"
          >
            <Icon name="refresh" className="h-4 w-4" />
            <span>Réessayer</span>
          </button>

          <Link
            href="/inbox"
            className="flex items-center justify-center gap-1.5 rounded-xl border border-mist-300 bg-white px-4 py-2.5 text-xs font-semibold text-ink-700 transition hover:bg-mist active:scale-95"
          >
            <span>Boîte de réception</span>
          </Link>
        </div>

        <div className="mt-6 border-t border-mist-200 pt-3">
          <button
            type="button"
            onClick={() => setShowDetails(!showDetails)}
            className="text-[11px] font-medium text-ink-400 hover:text-ink hover:underline"
          >
            {showDetails ? 'Masquer les détails techniques' : 'Afficher les détails techniques'}
          </button>

          {showDetails && (
            <div className="mt-2 rounded-xl bg-mist-100 p-3 text-left font-mono text-[10.5px] text-ink-700 border border-mist-200 overflow-x-auto max-h-36">
              <p className="font-bold text-coral-600">{error.name}: {error.message}</p>
              {error.digest && <p className="mt-1 text-ink-400">Digest: {error.digest}</p>}
              {error.stack && <pre className="mt-1 whitespace-pre-wrap text-[9.5px] text-ink-500">{error.stack}</pre>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
