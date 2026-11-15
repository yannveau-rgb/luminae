'use client';

/**
 * Graphiques du back-office, en SVG maison (aucune dépendance).
 *
 * Règles (validées avec le script de palette de la compétence dataviz) :
 *  - deux séries maximum par graphique : `lagoon-500` (#0E8C7D) puis
 *    `aurora-500` (#2FC6D4), ordre fixe. La paire passe les contrôles de
 *    séparation (daltonisme compris) ; aurora est faible sur blanc (2:1), d'où
 *    l'obligation d'une légende, d'étiquettes visibles et d'une vue tableau ;
 *  - un seul axe vertical, grille discrète, textes en encre (jamais dans la
 *    couleur de la série) ;
 *  - réticule + infobulle au survol ET au toucher ;
 *  - apparition par balayage, neutralisée par `prefers-reduced-motion`.
 */

import { useEffect, useId, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';

export const SERIES = {
  primary: '#0E8C7D', // lagoon-500
  secondary: '#2FC6D4' // aurora-500
} as const;

/* ── Utilitaires ───────────────────────────────────────────────────────────── */

/** Largeur réelle du conteneur : le SVG est dessiné à l'échelle 1 pour que le
 *  texte garde sa taille, au lieu d'être étiré par un viewBox fixe. */
function useWidth<T extends HTMLElement>() {
  // Ref de rappel : le nœud change quand on revient de la vue tableau, et
  // l'observateur doit suivre le nouveau nœud (une ref objet resterait sur
  // l'ancien, détaché, et le graphique ne se redimensionnerait plus).
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width] as const;
}

/** Graduations entières « rondes » (0, 2, 4… ou 0, 5, 10…). */
function niceTicks(max: number, count = 4) {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag);
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  return ticks;
}

const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/* ── Mini-courbe (tuile KPI) ───────────────────────────────────────────────── */

export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const gradientId = `spark-${useId().replace(/:/g, '')}`;
  const W = 100;
  const H = 28;
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 2 - (v / max) * (H - 4)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={cn('h-7 w-full overflow-visible', className)}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={SERIES.primary} stopOpacity="0.18" />
          <stop offset="100%" stopColor={SERIES.primary} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${W} ${H} L0 ${H} Z`} fill={`url(#${gradientId})`} />
      <path d={line} fill="none" stroke={SERIES.primary} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/* ── Graphique d'activité ──────────────────────────────────────────────────── */

export interface ActivityPoint {
  date: string;
  [series: string]: number | string;
}

export interface ActivitySeries {
  key: string;
  label: string;
  color: string;
  /** Remplissage sous la courbe (série principale seulement). */
  area?: boolean;
}

export function ActivityChart({
  data,
  series,
  height = 220,
  caption
}: {
  data: ActivityPoint[];
  series: ActivitySeries[];
  height?: number;
  /** Titre accessible du graphique et légende de la vue tableau. */
  caption: string;
}) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  // On retient la DATE survolée, pas l'index : en passant de 90 à 7 jours, un
  // index 80 pointerait hors de la nouvelle série et ferait planter le rendu.
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const hoverIndex = hoverDate === null ? -1 : data.findIndex((d) => d.date === hoverDate);
  const hover = hoverIndex >= 0 ? hoverIndex : null;
  const [showTable, setShowTable] = useState(false);
  const gradientId = `area-${useId().replace(/:/g, '')}`;

  const pad = { top: 12, right: 12, bottom: 26, left: 30 };
  const innerW = Math.max(0, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;

  const { ticks, top } = useMemo(() => {
    const max = Math.max(0, ...data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0)));
    const t = niceTicks(max);
    return { ticks: t, top: t[t.length - 1] || 1 };
  }, [data, series]);

  const x = (i: number) => pad.left + (data.length <= 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / top) * innerH;

  const paths = series.map((s) => {
    const pts = data.map((d, i) => [x(i), y(Number(d[s.key]) || 0)] as const);
    const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join(' ');
    const area = `${line} L${x(data.length - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z`;
    return { ...s, line, area };
  });

  // Étiquettes de l'axe X : début, milieu, fin (sans chevauchement sur mobile).
  const xLabels = data.length > 2 ? [0, Math.floor((data.length - 1) / 2), data.length - 1] : data.map((_, i) => i);

  function pick(clientX: number, rect: DOMRect) {
    if (data.length === 0 || innerW <= 0) return;
    const rel = (clientX - rect.left - pad.left) / innerW;
    const i = Math.max(0, Math.min(data.length - 1, Math.round(rel * (data.length - 1))));
    setHoverDate(data[i]?.date ?? null);
  }

  const totals = series.map((s) => data.reduce((a, d) => a + (Number(d[s.key]) || 0), 0));
  const tip = hover !== null ? data[hover] : null;

  return (
    <div className="space-y-3">
      {/* Légende = nom + total : l'identité n'est jamais portée par la couleur seule. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {series.map((s, i) => (
            <li key={s.key} className="flex items-center gap-1.5 text-xs text-ink-600">
              <span aria-hidden className="h-[3px] w-3.5 rounded-full" style={{ background: s.color }} />
              {s.label}
              <span className="font-semibold tabular-nums text-ink">{totals[i].toLocaleString('fr-FR')}</span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setShowTable((v) => !v)}
          aria-pressed={showTable}
          className="rounded-md px-2 py-1 text-2xs font-medium text-ink-500 transition-colors hover:bg-mist-100 hover:text-ink"
        >
          {showTable ? 'Voir le graphique' : 'Voir les données'}
        </button>
      </div>

      {showTable ? (
        <div className="max-h-[260px] overflow-auto rounded-lg border border-mist-200">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">{caption}</caption>
            <thead className="sticky top-0 bg-mist-50 text-ink-500">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Jour</th>
                {series.map((s) => (
                  <th key={s.key} scope="col" className="px-3 py-2 text-right font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-mist-200/70 text-ink-700">
              {data.map((d) => (
                <tr key={d.date}>
                  <td className="px-3 py-1.5">{shortDate(d.date)}</td>
                  {series.map((s) => (
                    <td key={s.key} className="px-3 py-1.5 text-right tabular-nums">
                      {Number(d[s.key]) || 0}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        // overflow-hidden : même absolu, un SVG trop large étend la zone de
        // défilement (et, sur mobile, élargit toute la page).
        <div ref={wrapRef} className="relative w-full overflow-hidden" style={{ height }}>
          {width > 0 && (
            <svg
              role="img"
              aria-label={`${caption}. ${series.map((s, i) => `${s.label} : ${totals[i]}`).join(', ')}.`}
              width={width}
              height={height}
              // Absolu : le SVG ne participe pas à la largeur minimale du conteneur,
              // sinon il garderait sa largeur précédente et bloquerait le rétrécissement.
              className="absolute inset-0 block touch-pan-y overflow-visible"
              onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
              onPointerDown={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
              onPointerLeave={(e) => e.pointerType === 'mouse' && setHoverDate(null)}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={SERIES.primary} stopOpacity="0.16" />
                  <stop offset="100%" stopColor={SERIES.primary} stopOpacity="0" />
                </linearGradient>
                {/* Balayage d'apparition de gauche à droite. */}
                <clipPath id={`${gradientId}-reveal`}>
                  <rect x="0" y="0" width={width} height={height} className="origin-left animate-chart-reveal" />
                </clipPath>
              </defs>

              {/* Grille et axe Y */}
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="#E9EFF3" strokeWidth="1" />
                  <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-ink-400 text-2xs tabular-nums">
                    {t}
                  </text>
                </g>
              ))}
              {xLabels.map((i) => (
                <text
                  key={i}
                  x={x(i)}
                  y={height - 6}
                  textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}
                  className="fill-ink-400 text-2xs"
                >
                  {data[i] ? shortDate(data[i].date) : ''}
                </text>
              ))}

              <g clipPath={`url(#${gradientId}-reveal)`}>
                {paths.map(
                  (p) => p.area && <path key={`${p.key}-area`} d={p.area} fill={`url(#${gradientId})`} />
                )}
                {paths.map((p) => (
                  <path
                    key={p.key}
                    d={p.line}
                    fill="none"
                    stroke={p.color}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ))}
              </g>

              {/* Réticule */}
              {hover !== null && (
                <g pointerEvents="none">
                  <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} stroke="#9FB2C0" strokeDasharray="3 3" />
                  {series.map((s) => (
                    <circle
                      key={s.key}
                      cx={x(hover)}
                      cy={y(Number(data[hover][s.key]) || 0)}
                      r="4"
                      fill={s.color}
                      stroke="#fff"
                      strokeWidth="2"
                    />
                  ))}
                </g>
              )}
            </svg>
          )}

          {tip && hover !== null && (
            <div
              role="status"
              className="pointer-events-none absolute top-1 z-10 min-w-[150px] animate-pop-in rounded-lg bg-ink-950 px-3 py-2 text-2xs text-mist-200 shadow-pop"
              style={{
                left: Math.min(Math.max(x(hover) - 75, 0), Math.max(0, width - 160))
              }}
            >
              <p className="mb-1 font-semibold capitalize text-white">{longDate(tip.date)}</p>
              {series.map((s) => (
                <p key={s.key} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
                    {s.label}
                  </span>
                  <span className="font-semibold tabular-nums text-white">{Number(tip[s.key]) || 0}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Jauge en anneau ───────────────────────────────────────────────────────── */

/** Part (0-100) affichée en anneau, valeur au centre. `null` = pas de donnée. */
export function RingGauge({
  value,
  label,
  size = 96,
  color = SERIES.primary
}: {
  value: number | null;
  label: string;
  size?: number;
  color?: string;
}) {
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} role="img" aria-label={value === null ? `${label} : pas de donnée` : `${label} : ${value} %`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E9EFF3" strokeWidth={stroke} />
        {/* À 0 %, l'extrémité arrondie dessinerait un point trompeur : pas d'arc. */}
        {value !== null && pct > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${(pct / 100) * c} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className="transition-[stroke-dasharray] duration-700 ease-out-soft"
          />
        )}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-display text-lg font-semibold tabular-nums text-ink">
        {value === null ? '—' : `${value} %`}
      </span>
    </div>
  );
}
