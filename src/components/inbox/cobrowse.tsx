'use client';

/**
 * Co-navigation côté conseiller : scène partagée par la carte du tiroir et le
 * plein écran (le canevas était dupliqué, avec des écarts de comportement).
 *
 * Ce que montre réellement la scène — et le dit à l'écran :
 *  - « Miroir » : une MAQUETTE de la page du visiteur, construite par
 *    `public/embed.js` (titres, boutons, liens, champs ; champs sensibles
 *    masqués). Ce n'est pas une copie visuelle de la page ;
 *  - « Aperçu » : la même URL rechargée dans un cadre, SANS la session du
 *    visiteur, et souvent refusée par le site (X-Frame-Options). Indicatif ;
 *  - le pointage déplace un pointeur chez le visiteur. Il ne clique pas à sa
 *    place : impossible depuis une page tierce, et ce serait indésirable.
 */

import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { safeHref } from '@/lib/safe-url';
import type { CoBrowseElementSummary } from '@/lib/cobrowse';

export interface CobrowseViewport {
  url?: string;
  title?: string;
  scrollX?: number;
  scrollY?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  docWidth?: number;
  docHeight?: number;
  elementsSummary?: CoBrowseElementSummary[];
}

export function CobrowseStage({
  viewport,
  fallbackUrl,
  laser,
  mode,
  onToggleMode,
  onPoint,
  fullscreen = false
}: {
  viewport: CobrowseViewport | null;
  fallbackUrl: string | null;
  laser: { x: number; y: number } | null;
  mode: 'dom' | 'iframe';
  onToggleMode: () => void;
  onPoint: (kind: 'cursor' | 'click', x: number, y: number) => void;
  fullscreen?: boolean;
}) {
  const hasMirror = Boolean(viewport?.elementsSummary && viewport.elementsSummary.length > 0);
  const previewUrl = viewport?.url || fallbackUrl;

  // Snap-to-Element : identifie l'élément DOM survolé pour afficher une infobulle lisible en 12px.
  const hoveredEl =
    hasMirror && laser && viewport?.elementsSummary
      ? (() => {
          const vw = Math.max(320, viewport.viewportWidth || 1280);
          const vh = Math.max(320, viewport.viewportHeight || 800);
          const px = (laser.x / 100) * vw;
          const py = (laser.y / 100) * vh;
          return viewport.elementsSummary.find(
            (el) => px >= el.left && px <= el.left + el.width && py >= el.top && py <= el.top + el.height
          );
        })()
      : null;

  function coords(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100))
    };
  }

  return (
    <div className={cn('flex min-h-0 flex-col gap-2', fullscreen && 'h-full')}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
        <span className="flex min-w-0 items-center gap-1.5 text-ink-600">
          <Icon name="globe" className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate font-medium" title={viewport?.url}>
            {viewport?.title || previewUrl || 'Page du visiteur'}
          </span>
        </span>
        <div className="flex items-center gap-1" role="group" aria-label="Mode d’affichage">
          {(
            [
              ['dom', 'Miroir', 'Maquette de la page, transmise par le visiteur'],
              ['iframe', 'Aperçu', 'Page rechargée sans la session du visiteur : indicatif, souvent bloquée par le site']
            ] as const
          ).map(([key, label, title]) => (
            <button
              key={key}
              type="button"
              aria-pressed={mode === key}
              title={title}
              onClick={() => mode !== key && onToggleMode()}
              className={cn(
                'h-6 rounded-md px-2 font-medium transition-colors',
                mode === key ? 'bg-ink-900 text-white' : 'text-ink-600 hover:bg-mist-100'
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div
        onPointerMove={(e) => {
          if (e.pointerType !== 'mouse') return;
          const { x, y } = coords(e);
          onPoint('cursor', x, y);
        }}
        onPointerDown={(e) => {
          const { x, y } = coords(e);
          onPoint('click', x, y);
        }}
        className={cn(
          'relative w-full cursor-crosshair touch-none select-none overflow-hidden rounded-lg border border-mist-300 bg-white',
          fullscreen ? 'min-h-0 flex-1' : 'aspect-[16/10]'
        )}
        aria-label="Zone de pointage : désignez un endroit de la page du visiteur"
      >
        {mode === 'dom' && hasMirror ? (
          <DomWireframeMirror
            elements={viewport!.elementsSummary!}
            viewportWidth={viewport?.viewportWidth}
            viewportHeight={viewport?.viewportHeight}
            fullscreen={fullscreen}
          />
        ) : mode === 'iframe' && previewUrl ? (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <iframe
              src={safeHref(previewUrl)}
              title="Aperçu indicatif de la page du visiteur"
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              className={cn(
                'pointer-events-none origin-top-left border-0',
                fullscreen ? 'h-full w-full' : 'h-[200%] w-[200%] scale-50'
              )}
            />
            <span className="absolute left-2 top-2 rounded-md bg-ink-950/75 px-2 py-0.5 text-2xs text-white">
              Aperçu indicatif · sans la session du visiteur
            </span>
          </div>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-mist-50 p-4 text-center">
            <Icon name="monitor" className="h-6 w-6 text-ink-400" />
            <p className="text-xs font-medium text-ink-700">
              {mode === 'dom' ? 'En attente de la page du visiteur…' : 'Aucune adresse de page connue.'}
            </p>
            <p className="max-w-[260px] text-2xs text-ink-500">
              {mode === 'dom'
                ? 'La maquette arrive dès que le visiteur a accepté et que sa page est capturée.'
                : 'Revenez au miroir.'}
            </p>
          </div>
        )}

        {hoveredEl && (
          <div className="pointer-events-none absolute right-2 top-2 z-10 max-w-[70%] truncate rounded-lg bg-ink-950/90 px-2.5 py-1 text-xs font-medium text-white shadow-pop">
            {hoveredEl.kind === 'masked' ? 'Champ sensible (masqué)' : hoveredEl.text || hoveredEl.tag}
          </div>
        )}

        {laser && (
          <span
            aria-hidden
            style={{ left: `${laser.x}%`, top: `${laser.y}%` }}
            className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-coral-500 ring-4 ring-coral-300/60 will-change-transform"
          />
        )}
      </div>

      <p className="flex items-center gap-1.5 text-2xs text-ink-500">
        <Icon name="pointer" className="h-3 w-3 shrink-0" />
        Survolez pour montrer, cliquez pour signaler un endroit. Le visiteur voit votre pointeur ; vous ne cliquez pas à
        sa place.
      </p>
    </div>
  );
}

/**
 * Miroir zéro-iframe : maquette proportionnelle des éléments visibles chez le
 * visiteur (titres, boutons, liens, champs ; champs sensibles masqués), jamais
 * bloquée par X-Frame-Options. Positions relatives à la fenêtre du visiteur.
 */
export function DomWireframeMirror({
  elements,
  viewportWidth = 1280,
  viewportHeight = 800,
  fullscreen = false
}: {
  elements: CoBrowseElementSummary[];
  viewportWidth?: number;
  viewportHeight?: number;
  fullscreen?: boolean;
}) {
  const vw = Math.max(320, viewportWidth || 1280);
  const vh = Math.max(320, viewportHeight || 800);

  return (
    <div className="pointer-events-none absolute inset-0 select-none overflow-hidden bg-gradient-to-b from-mist-50 to-white">
      {elements.map((el, idx) => {
        const isButton = el.kind === 'button';
        const isInput = el.kind === 'input';
        const isMasked = el.kind === 'masked';
        const isHeading = el.kind === 'heading';
        const isLink = el.kind === 'link';

        const x = Math.max(0, Math.min(98, (el.left / vw) * 100));
        const y = Math.max(0, Math.min(98, (el.top / vh) * 100));
        const w = Math.max(2, Math.min(100 - x, (el.width / vw) * 100));
        const h = Math.max(2, Math.min(100 - y, (el.height / vh) * 100));

        return (
          <div
            key={`${el.tag}-${idx}-${Math.round(x)}-${Math.round(y)}`}
            style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }}
            className={cn(
              'absolute flex items-center overflow-hidden rounded px-1.5 transition-all duration-150',
              isButton && 'justify-center bg-lagoon-600/90 font-semibold text-white',
              isInput && 'border border-mist-300 bg-white text-ink-600',
              isMasked && 'border border-dashed border-sun-300 bg-sun-50 text-ink-500',
              isHeading && 'bg-transparent font-semibold text-ink-900',
              isLink && 'border border-lagoon-200/60 bg-lagoon-50/70 text-lagoon-700 underline',
              !isButton && !isInput && !isMasked && !isHeading && !isLink && 'border border-mist-200/80 bg-mist-100/70 text-ink-700'
            )}
          >
            <span className={cn('truncate leading-tight', fullscreen ? 'text-xs' : 'text-[9.5px]')}>
              {isMasked ? '•••••••• (masqué)' : el.text || el.tag}
            </span>
          </div>
        );
      })}
    </div>
  );
}
