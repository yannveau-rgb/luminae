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

import { useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { safeHref } from '@/lib/safe-url';
import { isPublicHttpsUrl, type CoBrowseElementSummary } from '@/lib/cobrowse';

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

export type CobrowseDrawColor = '#E25C4A' | '#0E8C7D' | '#F59E0B' | '#2563EB';
const DRAW_COLORS: Array<{ color: CobrowseDrawColor; label: string }> = [
  { color: '#E25C4A', label: 'Corail' },
  { color: '#0E8C7D', label: 'Lagon' },
  { color: '#F59E0B', label: 'Ambre' },
  { color: '#2563EB', label: 'Bleu' }
];

const SPOTLIGHT_CHIPS = ['Cliquez ici', 'Remplissez ce champ', 'Vérifiez ici', 'Validez'];

export function CobrowseStage({
  viewport,
  fallbackUrl,
  laser,
  mode,
  onToggleMode,
  onPoint,
  onScroll,
  onScrollTop,
  onRefresh,
  onDraw,
  onClearDraw,
  onFillField,
  onNavigateUrl,
  onStartScreenShare,
  interactiveClick = false,
  onToggleInteractive,
  fullscreen = false
}: {
  viewport: CobrowseViewport | null;
  fallbackUrl: string | null;
  laser: { x: number; y: number } | null;
  mode: 'dom' | 'iframe';
  onToggleMode: () => void;
  onPoint: (kind: 'cursor' | 'click', x: number, y: number, interactive?: boolean, label?: string) => void;
  onScroll?: (deltaY: number) => void;
  onScrollTop?: () => void;
  onRefresh?: () => void;
  onDraw?: (points: Array<{ x: number; y: number }>, color: CobrowseDrawColor) => void;
  onClearDraw?: () => void;
  onFillField?: (x: number, y: number, value: string) => void;
  onNavigateUrl?: (url: string, label?: string) => void;
  onStartScreenShare?: () => void;
  interactiveClick?: boolean;
  onToggleInteractive?: () => void;
  fullscreen?: boolean;
}) {
  const lastMoveAtRef = useRef(0);
  const lastWheelAtRef = useRef(0);
  const [tool, setTool] = useState<'spotlight' | 'draw' | 'click' | 'fill'>(() =>
    interactiveClick ? 'click' : 'spotlight'
  );
  const [spotlightLabel, setSpotlightLabel] = useState('Cliquez ici');
  const [drawColor, setDrawColor] = useState<CobrowseDrawColor>('#E25C4A');
  const [strokes, setStrokes] = useState<Array<{ color: CobrowseDrawColor; points: Array<{ x: number; y: number }> }>>([]);
  const [activeStroke, setActiveStroke] = useState<Array<{ x: number; y: number }> | null>(null);
  const [fillOpen, setFillOpen] = useState(false);
  const [fillValue, setFillValue] = useState('');
  const [navOpen, setNavOpen] = useState(false);
  const [navUrl, setNavUrl] = useState('');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const hasMirror = Boolean(viewport?.elementsSummary && viewport.elementsSummary.length > 0);
  const previewUrl = viewport?.url || fallbackUrl;
  // Cadre d'aperçu : https public seulement (voir isPublicHttpsUrl).
  const framableUrl = previewUrl && isPublicHttpsUrl(previewUrl) ? previewUrl : null;

  const effectiveTool = interactiveClick && tool === 'spotlight' ? 'click' : tool;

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

  function selectTool(next: 'spotlight' | 'draw' | 'click' | 'fill') {
    setTool(next);
    if (next === 'click' && !interactiveClick) onToggleInteractive?.();
    if (next !== 'click' && interactiveClick) onToggleInteractive?.();
    if (next !== 'fill') setFillOpen(false);
  }

  function handleClearDrawings() {
    setStrokes([]);
    setActiveStroke(null);
    onClearDraw?.();
  }

  function submitNavigate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = navUrl.trim();
    if (!trimmed || !isPublicHttpsUrl(trimmed)) {
      setStatusFeedback('Saisissez une adresse https:// valide.');
      return;
    }
    onNavigateUrl?.(trimmed);
    setStatusFeedback('Invitation à ouvrir la page envoyée au correspondant.');
    setNavOpen(false);
    setNavUrl('');
    setTimeout(() => setStatusFeedback(null), 3500);
  }

  const scrollPercent =
    viewport?.docHeight && viewport?.viewportHeight && viewport.docHeight > viewport.viewportHeight
      ? Math.min(100, Math.round(((viewport.scrollY ?? 0) / Math.max(1, viewport.docHeight - viewport.viewportHeight)) * 100))
      : 0;

  return (
    <div className={cn('flex min-h-0 flex-col gap-2', fullscreen && 'h-full')}>
      {/* Barre supérieure : page active, modes outil, scroll et actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
        <span className="flex min-w-0 items-center gap-1.5 text-ink-600">
          <Icon name="globe" className="h-3.5 w-3.5 shrink-0 text-lagoon-600" />
          <span className="max-w-[260px] truncate font-medium" title={viewport?.url}>
            {viewport?.title || previewUrl || 'Page du visiteur'}
          </span>
          {viewport?.viewportWidth ? (
            <span className="hidden rounded bg-mist-100 px-1.5 py-0.5 font-mono text-[10px] text-ink-500 sm:inline">
              {viewport.viewportWidth}×{viewport.viewportHeight} · {scrollPercent}%
            </span>
          ) : null}
        </span>

        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Contrôles co-écran">
          {/* Outils d'interaction */}
          <button
            type="button"
            onClick={() => selectTool('spotlight')}
            title="Pointer et entourer un élément sans cliquer"
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition-colors',
              effectiveTool === 'spotlight'
                ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700'
                : 'border-mist-200 bg-white text-ink-600 hover:bg-mist-100'
            )}
          >
            <Icon name="target" className="h-3.5 w-3.5" />
            <span>Spotlight</span>
          </button>

          {onDraw && (
            <button
              type="button"
              onClick={() => selectTool('draw')}
              title="Dessiner à main levée sur l’écran du correspondant"
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition-colors',
                effectiveTool === 'draw'
                  ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700'
                  : 'border-mist-200 bg-white text-ink-600 hover:bg-mist-100'
              )}
            >
              <Icon name="pen" className="h-3.5 w-3.5" />
              <span>Dessiner</span>
            </button>
          )}

          {onToggleInteractive && (
            <button
              type="button"
              onClick={() => selectTool('click')}
              title="Cliquer directement sur les boutons et liens non sensibles du correspondant"
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition-colors',
                effectiveTool === 'click'
                  ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700'
                  : 'border-mist-200 bg-white text-ink-600 hover:bg-mist-100'
              )}
            >
              <Icon name="mouse" className="h-3.5 w-3.5" />
              <span>Clic assisté</span>
            </button>
          )}

          {onFillField && (
            <button
              type="button"
              onClick={() => {
                setFillOpen((v) => !v);
                setNavOpen(false);
                selectTool('fill');
              }}
              title="Saisir un texte puis cliquer dans un champ non sensible chez le correspondant"
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition-colors',
                effectiveTool === 'fill'
                  ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700'
                  : 'border-mist-200 bg-white text-ink-600 hover:bg-mist-100'
              )}
            >
              <Icon name="edit" className="h-3.5 w-3.5" />
              <span>Remplir champ</span>
            </button>
          )}

          {onNavigateUrl && (
            <button
              type="button"
              onClick={() => {
                setNavOpen((v) => !v);
                setFillOpen(false);
              }}
              title="Proposer une page au correspondant"
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition-colors',
                navOpen
                  ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700'
                  : 'border-mist-200 bg-white text-ink-600 hover:bg-mist-100'
              )}
            >
              <Icon name="external" className="h-3.5 w-3.5" />
              <span>Guider vers URL</span>
            </button>
          )}

          {onScroll && (
            <>
              <span className="mx-0.5 h-4 w-px bg-mist-200" aria-hidden />
              {onScrollTop && (
                <button
                  type="button"
                  onClick={onScrollTop}
                  title="Remonter tout en haut de la page"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-mist-200 bg-white px-2 font-medium text-ink-600 hover:bg-mist-100"
                >
                  <Icon name="arrow-up-to-line" className="h-3 w-3" />
                  <span className="hidden md:inline">Début</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onScroll(-360)}
                title="Faire défiler vers le haut"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-mist-200 bg-white px-2 font-medium text-ink-600 hover:bg-mist-100"
              >
                <Icon name="arrow-up" className="h-3 w-3" />
                <span>Haut</span>
              </button>
              <button
                type="button"
                onClick={() => onScroll(360)}
                title="Faire défiler vers le bas"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-mist-200 bg-white px-2 font-medium text-ink-600 hover:bg-mist-100"
              >
                <Icon name="arrow-down" className="h-3 w-3" />
                <span>Bas</span>
              </button>
            </>
          )}

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              title="Actualiser la capture de la page"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-mist-200 bg-white px-2 font-medium text-ink-600 hover:bg-mist-100"
            >
              <Icon name="refresh" className="h-3 w-3" />
            </button>
          )}

          {onStartScreenShare && (
            <button
              type="button"
              onClick={onStartScreenShare}
              title="Basculer vers un vrai partage d'écran complet (flux vidéo)"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-lagoon-200 bg-lagoon-50 px-2 font-semibold text-lagoon-700 hover:bg-lagoon-100"
            >
              <Icon name="monitor" className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Partage écran</span>
            </button>
          )}

          <span className="mx-0.5 h-4 w-px bg-mist-200" aria-hidden />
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
                'h-7 rounded-md px-2 font-medium transition-colors',
                mode === key ? 'bg-ink-900 text-white' : 'text-ink-600 hover:bg-mist-100'
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Sous-barre contextuelle selon l'outil actif */}
      {effectiveTool === 'spotlight' && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-mist-200 bg-mist-50/70 px-2.5 py-1.5 text-2xs">
          <span className="font-semibold text-ink-500">Étiquette Spotlight :</span>
          {SPOTLIGHT_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setSpotlightLabel(chip)}
              className={cn(
                'rounded-full border px-2 py-0.5 font-medium transition',
                spotlightLabel === chip
                  ? 'border-lagoon-500 bg-lagoon-600 text-white'
                  : 'border-mist-200 bg-white text-ink-600 hover:bg-mist-100'
              )}
            >
              {chip}
            </button>
          ))}
          <input
            type="text"
            maxLength={50}
            value={spotlightLabel}
            onChange={(e) => setSpotlightLabel(e.target.value)}
            placeholder="Message personnalisé…"
            aria-label="Message affiché avec le spotlight"
            className="h-6 w-full min-w-0 flex-1 rounded-md border border-mist-300 bg-white px-2 text-2xs text-ink outline-none focus:border-lagoon-500 sm:w-auto sm:min-w-[140px]"
          />
        </div>
      )}

      {effectiveTool === 'draw' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-mist-200 bg-mist-50/70 px-2.5 py-1.5 text-2xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-ink-500">Couleur du tracé :</span>
            {DRAW_COLORS.map((c) => (
              <button
                key={c.color}
                type="button"
                aria-label={c.label}
                onClick={() => setDrawColor(c.color)}
                className={cn(
                  'h-5 w-5 rounded-full border-2 transition-transform',
                  drawColor === c.color ? 'scale-110 border-ink' : 'border-white'
                )}
                style={{ backgroundColor: c.color }}
              />
            ))}
            <span className="text-ink-500">Maintenez le clic et tracez directement sur la page.</span>
          </div>
          <button
            type="button"
            onClick={handleClearDrawings}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-mist-300 bg-white px-2 font-medium text-ink-700 hover:bg-mist-100"
          >
            <Icon name="eraser" className="h-3 w-3" />
            <span>Effacer tracés</span>
          </button>
        </div>
      )}

      {(effectiveTool === 'fill' || fillOpen) && onFillField && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-lagoon-200 bg-lagoon-50/60 px-2.5 py-1.5 text-2xs">
          <span className="font-semibold text-lagoon-700">Saisie guidée :</span>
          <input
            type="text"
            maxLength={250}
            value={fillValue}
            onChange={(e) => setFillValue(e.target.value)}
            placeholder="Texte à saisir (les champs sensibles restent protégés)…"
            className="h-6 w-full min-w-0 flex-1 rounded-md border border-mist-300 bg-white px-2 text-2xs text-ink outline-none focus:border-lagoon-500 sm:w-auto sm:min-w-[180px]"
          />
          <span className="text-ink-600">Puis cliquez sur le champ cible dans l’aperçu ci-dessous.</span>
        </div>
      )}

      {navOpen && onNavigateUrl && (
        <form
          onSubmit={submitNavigate}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-mist-200 bg-mist-50/80 px-2.5 py-1.5 text-2xs"
        >
          <span className="font-semibold text-ink-600">URL à proposer :</span>
          <input
            type="url"
            required
            value={navUrl}
            onChange={(e) => setNavUrl(e.target.value)}
            placeholder="https://votre-site.fr/aide/etape-2"
            className="h-6 w-full min-w-0 flex-1 rounded-md border border-mist-300 bg-white px-2 text-2xs text-ink outline-none focus:border-lagoon-500 sm:w-auto sm:min-w-[180px]"
          />
          <button
            type="submit"
            className="h-6 rounded-md bg-lagoon-600 px-2.5 font-semibold text-white hover:bg-lagoon-700"
          >
            Envoyer l’invitation
          </button>
        </form>
      )}

      {statusFeedback && (
        <p className="rounded-lg bg-lagoon-50 px-2.5 py-1 text-2xs font-medium text-lagoon-700">
          {statusFeedback}
        </p>
      )}

      {/* Canevas interactif */}
      <div
        onPointerMove={(e) => {
          const pt = coords(e);
          if (effectiveTool === 'draw' && activeStroke) {
            setActiveStroke((prev) => (prev ? [...prev.slice(-78), pt] : [pt]));
            return;
          }
          if (e.pointerType !== 'mouse') return;
          const now = Date.now();
          if (now - lastMoveAtRef.current < 80) return;
          lastMoveAtRef.current = now;
          onPoint('cursor', pt.x, pt.y);
        }}
        onPointerDown={(e) => {
          const pt = coords(e);
          if (effectiveTool === 'draw') {
            setActiveStroke([pt]);
            return;
          }
          if (effectiveTool === 'fill' && onFillField) {
            if (!fillValue.trim()) {
              setStatusFeedback('Saisissez d’abord le texte à remplir ci-dessus.');
              return;
            }
            onFillField(pt.x, pt.y, fillValue);
            setStatusFeedback('Texte envoyé vers le champ visé (si non sensible).');
            setTimeout(() => setStatusFeedback(null), 2500);
            return;
          }
          onPoint('click', pt.x, pt.y, effectiveTool === 'click', effectiveTool === 'spotlight' ? spotlightLabel : undefined);
        }}
        onPointerUp={() => {
          if (effectiveTool === 'draw' && activeStroke) {
            if (activeStroke.length >= 2) {
              setStrokes((prev) => [...prev.slice(-24), { color: drawColor, points: activeStroke }]);
              onDraw?.(activeStroke, drawColor);
            }
            setActiveStroke(null);
          }
        }}
        onPointerLeave={() => {
          if (effectiveTool === 'draw' && activeStroke) {
            if (activeStroke.length >= 2) {
              setStrokes((prev) => [...prev.slice(-24), { color: drawColor, points: activeStroke }]);
              onDraw?.(activeStroke, drawColor);
            }
            setActiveStroke(null);
          }
        }}
        onWheel={(e) => {
          if (!onScroll) return;
          if (Math.abs(e.deltaY) < 8) return;
          const now = Date.now();
          if (now - lastWheelAtRef.current < 180) return;
          lastWheelAtRef.current = now;
          onScroll(Math.round(e.deltaY));
        }}
        className={cn(
          'relative w-full cursor-crosshair touch-none select-none overflow-hidden rounded-lg border border-mist-300 bg-white',
          fullscreen ? 'min-h-0 flex-1' : 'aspect-[16/10]'
        )}
        aria-label="Zone de co-navigation : cliquez pour interagir ou faites défiler à la molette"
      >
        {mode === 'dom' && hasMirror ? (
          <DomWireframeMirror
            elements={viewport!.elementsSummary!}
            viewportWidth={viewport?.viewportWidth}
            viewportHeight={viewport?.viewportHeight}
            fullscreen={fullscreen}
          />
        ) : mode === 'iframe' && framableUrl ? (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <iframe
              src={safeHref(framableUrl)}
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
              {mode === 'dom' ? 'En attente de la page du visiteur…' : 'Aucun aperçu possible (adresse inconnue ou non publique).'}
            </p>
            <p className="max-w-[260px] text-2xs text-ink-500">
              {mode === 'dom'
                ? 'La maquette arrive dès que le visiteur a accepté et que sa page est capturée.'
                : 'Revenez au miroir.'}
            </p>
          </div>
        )}

        {/* Tracés d'annotation affichés côté conseiller */}
        {(strokes.length > 0 || (activeStroke && activeStroke.length >= 2)) && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 z-20 h-full w-full"
            aria-hidden
          >
            {strokes.map((st, idx) => (
              <polyline
                key={idx}
                fill="none"
                stroke={st.color}
                strokeWidth="0.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={st.points.map((p) => `${p.x},${p.y}`).join(' ')}
              />
            ))}
            {activeStroke && activeStroke.length >= 2 && (
              <polyline
                fill="none"
                stroke={drawColor}
                strokeWidth="0.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={activeStroke.map((p) => `${p.x},${p.y}`).join(' ')}
              />
            )}
          </svg>
        )}

        {hoveredEl && (
          <div className="pointer-events-none absolute right-2 top-2 z-20 max-w-[70%] truncate rounded-lg bg-ink-950/90 px-2.5 py-1 text-xs font-medium text-white shadow-pop">
            {hoveredEl.kind === 'masked' ? 'Champ sensible (masqué)' : hoveredEl.text || hoveredEl.tag}
          </div>
        )}

        {laser && (
          <span
            aria-hidden
            style={{ left: `${laser.x}%`, top: `${laser.y}%` }}
            className="pointer-events-none absolute z-30 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-coral-500 ring-4 ring-coral-300/60 will-change-transform"
          />
        )}
      </div>

      <p className="flex items-center gap-1.5 text-2xs text-ink-500">
        <Icon name="pointer" className="h-3 w-3 shrink-0" />
        Molette ou boutons Haut/Bas pour défiler ·
        {effectiveTool === 'draw'
          ? ' Tracez à main levée pour entourer un élément chez le correspondant.'
          : effectiveTool === 'fill'
            ? ' Cliquez sur un champ texte non sensible pour y insérer votre texte.'
            : effectiveTool === 'click'
              ? ' Clic assisté actif : cliquez sur les boutons et liens non sensibles.'
              : ' Cliquez pour illuminer un élément avec votre étiquette Spotlight.'}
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
    <div className="pointer-events-none absolute inset-0 select-none overflow-hidden bg-mist-50">
      {elements.map((el, idx) => {
        const isButton = el.kind === 'button';
        const isInput = el.kind === 'input';
        const isMasked = el.kind === 'masked';
        const isHeading = el.kind === 'heading';
        const isLink = el.kind === 'link';
        const isCard = el.kind === 'card';

        const x = Math.max(0, Math.min(99, (el.left / vw) * 100));
        const y = Math.max(0, Math.min(99, (el.top / vh) * 100));
        const w = Math.max(1.5, Math.min(100 - x, (el.width / vw) * 100));
        const h = Math.max(1.5, Math.min(100 - y, (el.height / vh) * 100));

        const scaleFactor = fullscreen ? 0.85 : 0.42;
        const computedFontPx = el.fontSize ? Math.max(8, Math.min(26, Math.round(el.fontSize * scaleFactor))) : undefined;
        const computedRadius = typeof el.radius === 'number' ? Math.min(24, Math.round(el.radius * scaleFactor)) : undefined;

        const inlineStyle: React.CSSProperties = {
          left: `${x}%`,
          top: `${y}%`,
          width: `${w}%`,
          height: `${h}%`,
          ...(el.bg ? { backgroundColor: el.bg } : {}),
          ...(el.color ? { color: el.color } : {}),
          ...(el.border ? { borderColor: el.border, borderWidth: 1, borderStyle: 'solid' } : {}),
          ...(typeof computedRadius === 'number' ? { borderRadius: `${computedRadius}px` } : {}),
          ...(computedFontPx ? { fontSize: `${computedFontPx}px` } : {}),
          ...(el.align ? { textAlign: el.align } : {})
        };

        const displayLabel = isMasked ? '•••••••• (masqué)' : el.text ?? '';

        return (
          <div
            key={`${el.tag}-${idx}-${Math.round(x)}-${Math.round(y)}`}
            style={inlineStyle}
            className={cn(
              'absolute flex items-center overflow-hidden transition-all duration-150',
              isCard ? 'z-0' : 'z-10 px-1.5',
              el.align === 'center' ? 'justify-center' : el.align === 'right' ? 'justify-end' : 'justify-start',
              el.bold && 'font-semibold',
              !el.bg && isButton && 'bg-lagoon-600 text-white',
              !el.bg && isInput && 'border border-mist-300 bg-white text-ink-600',
              isMasked && 'border border-dashed border-sun-300 bg-sun-50 text-ink-500',
              !el.color && isHeading && 'font-semibold text-ink-900',
              !el.color && isLink && 'text-lagoon-700',
              !el.bg && !el.border && isCard && 'border border-mist-200/70 bg-white/85'
            )}
          >
            {displayLabel && <span className="truncate leading-snug">{displayLabel}</span>}
          </div>
        );
      })}
    </div>
  );
}
