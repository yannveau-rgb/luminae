'use client';

/**
 * Éléments « verre liquide » de la navigation.
 *
 * Deux composants, une même physique :
 *  - `LiquidIndicator` : capsule de verre qui glisse vers l'entrée active de la
 *    barre latérale et s'étire pendant le trajet, comme une goutte tirée par sa
 *    tension de surface ;
 *  - `FlowTabBar` : barre d'onglets mobile dont le bord supérieur se soulève en
 *    ménisque au-dessus de l'onglet actif.
 *
 * Contraintes tenues :
 *  - la boucle `requestAnimationFrame` s'arrête dès que le ressort est au
 *    repos : aucune animation permanente, aucun coût au repos ;
 *  - `prefers-reduced-motion` est lu en JS (la règle CSS globale n'arrête pas
 *    une animation pilotée par script) : la goutte se pose alors sans trajet ;
 *  - aucune dépendance : un ressort amorti suffit.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { cn } from '@/lib/utils';

/* ── Mouvement réduit ──────────────────────────────────────────────────────── */

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* ── Ressort amorti ────────────────────────────────────────────────────────── */

type SpringState = { x: number; v: number };

/** Avance un ressort d'un pas `dt` vers `target`. Légèrement sous-amorti : la
 *  goutte dépasse à peine sa cible puis se pose, sans osciller longtemps. */
function stepSpring(s: SpringState, target: number, dt: number, stiffness: number, damping: number) {
  s.v += ((target - s.x) * stiffness - s.v * damping) * dt;
  s.x += s.v * dt;
}

function atRest(s: SpringState, target: number) {
  return Math.abs(target - s.x) < 0.05 && Math.abs(s.v) < 0.05;
}

/* ════════════════════════════════════════════════════════════════════════════
   1. Indicateur de la barre latérale
   ════════════════════════════════════════════════════════════════════════════ */

/**
 * À placer DANS le conteneur défilant de la navigation (qui doit être
 * `relative`) : l'indicateur suit ainsi le défilement sans recalcul.
 * L'entrée active est repérée par `data-liquid-active="true"` ; si elle n'est
 * pas rendue (groupe replié, rail masqué), l'indicateur disparaît.
 * `watch` liste ce qui peut déplacer l'entrée active (page, groupes, repli).
 */
export function LiquidIndicator({
  containerRef,
  watch
}: {
  containerRef: React.RefObject<HTMLElement | null>;
  watch: unknown[];
}) {
  const capsuleRef = useRef<HTMLDivElement>(null);
  const top = useRef<SpringState>({ x: 0, v: 0 });
  const height = useRef<SpringState>({ x: 0, v: 0 });
  const target = useRef({ top: 0, height: 0, left: 0, width: 0 });
  const raf = useRef<number | null>(null);
  const placed = useRef(false);
  const [visible, setVisible] = useState(false);

  const render = useCallback(() => {
    const el = capsuleRef.current;
    if (!el) return;
    // Étirement liquide : la capsule s'allonge avec la vitesse, puis se rétracte.
    const stretch = Math.min(12, Math.abs(top.current.v) * 0.018);
    el.style.transform = `translate3d(${target.current.left}px, ${top.current.x - stretch / 2}px, 0)`;
    el.style.height = `${height.current.x + stretch}px`;
    el.style.width = `${target.current.width}px`;
  }, []);

  const animate = useCallback(() => {
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.033);
      last = now;
      stepSpring(top.current, target.current.top, dt, 300, 24);
      stepSpring(height.current, target.current.height, dt, 300, 26);
      render();
      if (atRest(top.current, target.current.top) && atRest(height.current, target.current.height)) {
        top.current.x = target.current.top;
        height.current.x = target.current.height;
        render();
        raf.current = null;
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    if (raf.current === null) raf.current = requestAnimationFrame(tick);
  }, [render]);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    // Un élément masqué (display:none) n'a pas de parent de positionnement.
    const active = Array.from(container.querySelectorAll<HTMLElement>('[data-liquid-active="true"]')).find(
      (el) => el.offsetParent !== null
    );
    if (!active) {
      setVisible(false);
      placed.current = false;
      return;
    }
    const c = container.getBoundingClientRect();
    const r = active.getBoundingClientRect();
    target.current = {
      top: r.top - c.top + container.scrollTop,
      height: r.height,
      left: r.left - c.left + container.scrollLeft,
      width: r.width
    };
    setVisible(true);
    if (!placed.current || prefersReducedMotion()) {
      // Première pose (ou mouvement réduit) : pas de trajet depuis le haut.
      placed.current = true;
      top.current = { x: target.current.top, v: 0 };
      height.current = { x: target.current.height, v: 0 };
      render();
      return;
    }
    animate();
  }, [containerRef, animate, render]);

  // Mesure après chaque rendu qui peut déplacer l'entrée active.
  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, watch);

  // La largeur change avec le repli en rail et le redimensionnement.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    return () => ro.disconnect();
  }, [containerRef, measure]);

  useEffect(
    () => () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    },
    []
  );

  return (
    <div
      ref={capsuleRef}
      aria-hidden
      className={cn(
        'pointer-events-none absolute left-0 top-0 rounded-lg transition-opacity duration-200',
        visible ? 'opacity-100' : 'opacity-0'
      )}
      style={{
        // Verre teinté : reflet blanc en haut (ménisque), lumière d'eau dessous.
        background:
          'linear-gradient(180deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.03) 45%, rgba(47,198,212,0.10) 100%), rgba(14,140,125,0.20)',
        boxShadow:
          'inset 0 1px 0 rgba(255,255,255,0.22), inset 0 0 0 1px rgba(91,196,181,0.28), 0 6px 18px -6px rgba(47,198,212,0.45)'
      }}
    >
      {/* Trait lumineux à gauche : le reflet de la goutte sur le bord. */}
      <span
        className="absolute left-0 top-1/2 h-3.5 w-[2.5px] -translate-y-1/2 rounded-full bg-aurora-300"
        style={{ boxShadow: '0 0 8px 1px rgba(47,198,212,0.85)' }}
      />
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   2. Barre d'onglets mobile en goutte d'eau
   ════════════════════════════════════════════════════════════════════════════ */

export type FlowTab = {
  key: string;
  label: string;
  icon: IconName;
  badge?: number;
  /** Bouton d'action (ouvre un tiroir) et non une page : pas d'`aria-current`. */
  action?: boolean;
};

const BAR_H = 58; // hauteur de la barre (zone tactile ≥ 44 px)
const DOME = 14; // hauteur maximale du ménisque au-dessus du bord
const HALF_W = 30; // demi-largeur de la base de la goutte
const RADIUS = 20;

/** Contour fermé : rectangle arrondi dont le bord haut se soulève en goutte. */
function dropletPath(w: number, cx: number, h: number, halfW: number, skew: number) {
  const top = DOME + 0.5;
  const bottom = DOME + BAR_H - 0.5;
  const left = 0.5;
  const right = w - 0.5;
  const r = RADIUS;
  const lf = Math.max(left + r + 2, cx - halfW);
  const rf = Math.min(right - r - 2, cx + halfW);
  const half = Math.max(10, (rf - lf) / 2);
  const crest = Math.max(lf + 6, Math.min(rf - 6, (lf + rf) / 2 + skew));
  const peak = top - Math.max(0, h);
  const foot = half * 0.54;
  const crown = half * 0.44;
  const f = (n: number) => n.toFixed(2);
  return [
    `M ${f(left + r)} ${f(top)}`,
    `L ${f(lf)} ${f(top)}`,
    `C ${f(lf + foot)} ${f(top)}, ${f(crest - crown)} ${f(peak)}, ${f(crest)} ${f(peak)}`,
    `C ${f(crest + crown)} ${f(peak)}, ${f(rf - foot)} ${f(top)}, ${f(rf)} ${f(top)}`,
    `L ${f(right - r)} ${f(top)}`,
    `A ${r} ${r} 0 0 1 ${f(right)} ${f(top + r)}`,
    `L ${f(right)} ${f(bottom - r)}`,
    `A ${r} ${r} 0 0 1 ${f(right - r)} ${f(bottom)}`,
    `L ${f(left + r)} ${f(bottom)}`,
    `A ${r} ${r} 0 0 1 ${f(left)} ${f(bottom - r)}`,
    `L ${f(left)} ${f(top + r)}`,
    `A ${r} ${r} 0 0 1 ${f(left + r)} ${f(top)}`,
    'Z'
  ].join(' ');
}

export function FlowTabBar({
  tabs,
  active,
  onSelect,
  className
}: {
  tabs: FlowTab[];
  /** Clé de l'onglet actif, ou `null` si la page courante n'en a pas. */
  active: string | null;
  onSelect: (key: string) => void;
  className?: string;
}) {
  // useId produit « :r1: », invalide dans `url(#…)`.
  const clipId = `flow-clip-${useId().replace(/:/g, '')}`;
  const navRef = useRef<HTMLElement>(null);
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const clipRef = useRef<SVGPathElement>(null);
  const rimRef = useRef<SVGPathElement>(null);
  const dashRef = useRef<HTMLSpanElement>(null);
  const glowRef = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);

  const x = useRef<SpringState>({ x: 0, v: 0 });
  const dome = useRef<SpringState>({ x: 0, v: 0 });
  const centers = useRef<number[]>([]);
  const raf = useRef<number | null>(null);
  const placed = useRef(false);
  const activeIndex = tabs.findIndex((t) => t.key === active);
  // La boucle d'animation lit la cible ici : un second toucher pendant le trajet
  // redirige la goutte au lieu d'être ignoré par la boucle déjà lancée.
  const activeRef = useRef(activeIndex);

  const draw = useCallback(() => {
    const w = navRef.current?.clientWidth ?? 0;
    if (!w) return;
    const skew = Math.max(-5, Math.min(5, x.current.v * 0.012));
    // Pendant le trajet la goutte s'aplatit et s'élargit, puis se reforme.
    const melt = Math.min(0.8, Math.abs(x.current.v) / 900);
    const d = dropletPath(w, x.current.x, dome.current.x * (1 - melt), HALF_W * (1 + 0.25 * melt), skew);
    clipRef.current?.setAttribute('d', d);
    rimRef.current?.setAttribute('d', d);
    if (dashRef.current) {
      const stretch = 1 + Math.min(0.6, Math.abs(x.current.v) / 800);
      dashRef.current.style.transform = `translate3d(${x.current.x - 8}px, 0, 0) scaleX(${stretch})`;
    }
    if (glowRef.current) glowRef.current.style.transform = `translate3d(${x.current.x - 60}px, 0, 0)`;
  }, []);

  const animate = useCallback(() => {
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.033);
      last = now;
      const i = activeRef.current;
      const tx = centers.current[i] ?? 0;
      const td = i >= 0 ? DOME : 0;
      stepSpring(x.current, tx, dt, 220, 22);
      // Ressort du ménisque plus souple : la goutte « tremble » en arrivant.
      stepSpring(dome.current, td, dt, 260, 15);
      draw();
      if (atRest(x.current, tx) && atRest(dome.current, td)) {
        raf.current = null;
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    if (raf.current === null) raf.current = requestAnimationFrame(tick);
  }, [draw]);

  const measure = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const n = nav.getBoundingClientRect();
    setWidth(n.width);
    centers.current = btnRefs.current.map((b) => {
      if (!b) return 0;
      const r = b.getBoundingClientRect();
      return r.left - n.left + r.width / 2;
    });
  }, []);

  useLayoutEffect(() => {
    activeRef.current = activeIndex;
    measure();
    const tx = centers.current[activeIndex] ?? 0;
    if (!placed.current || prefersReducedMotion()) {
      placed.current = true;
      x.current = { x: tx, v: 0 };
      dome.current = { x: activeIndex >= 0 ? DOME : 0, v: 0 };
      draw();
      return;
    }
    // Petite impulsion au changement d'onglet : la goutte se tasse puis remonte.
    dome.current.v -= 60;
    animate();
  }, [activeIndex, measure, animate, draw]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      measure();
      // Pendant un trajet, la boucle lit déjà les nouveaux centres : ne pas la
      // court-circuiter en posant la goutte d'un coup.
      if (raf.current !== null) return;
      x.current = { x: centers.current[activeRef.current] ?? 0, v: 0 };
      draw();
    });
    ro.observe(nav);
    return () => ro.disconnect();
  }, [measure, draw]);

  useEffect(
    () => () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    },
    []
  );

  const h = DOME + BAR_H;

  return (
    <nav
      ref={navRef}
      aria-label="Navigation rapide"
      className={cn('relative select-none', className)}
      style={{ height: h }}
    >
      {/* Halo d'eau diffus sous la goutte active. */}
      <span
        ref={glowRef}
        aria-hidden
        className={cn(
          'pointer-events-none absolute bottom-0 left-0 h-16 w-[120px] rounded-full blur-2xl transition-opacity duration-300',
          activeIndex >= 0 ? 'opacity-100' : 'opacity-0'
        )}
        style={{ background: 'radial-gradient(closest-side, rgba(47,198,212,0.45), rgba(14,140,125,0.12), transparent)' }}
      />

      {/* Verre dépoli découpé à la forme exacte de la goutte. */}
      <div
        aria-hidden
        className="liquid-glass-ink pointer-events-none absolute inset-0"
        style={{ clipPath: `url(#${clipId})`, WebkitClipPath: `url(#${clipId})`, boxShadow: 'none' }}
      />

      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={width || '100%'}
        height={h}
        viewBox={`0 0 ${width || 1} ${h}`}
        fill="none"
      >
        <defs>
          <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
            <path ref={clipRef} />
          </clipPath>
          {/* Liseré spéculaire : plus clair sur le dôme, presque invisible ailleurs. */}
          <linearGradient id={`${clipId}-rim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#9BE9F0" stopOpacity="0.9" />
            <stop offset="35%" stopColor="#5BC4B5" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.08" />
          </linearGradient>
        </defs>
        <path ref={rimRef} stroke={`url(#${clipId}-rim)`} strokeWidth="1" />
      </svg>

      {/* Trait lumineux sous l'icône active. */}
      <span
        ref={dashRef}
        aria-hidden
        className={cn(
          'pointer-events-none absolute bottom-2 left-0 h-[2.5px] w-4 rounded-full bg-aurora-300 transition-opacity duration-200',
          activeIndex >= 0 ? 'opacity-100' : 'opacity-0'
        )}
        style={{ boxShadow: '0 0 10px 1.5px rgba(47,198,212,0.85)' }}
      />

      <ul className="absolute inset-x-0 bottom-0 flex items-center justify-around px-2" style={{ height: BAR_H }}>
        {tabs.map((tab, i) => {
          const isActive = i === activeIndex;
          return (
            <li key={tab.key} className="flex flex-1 justify-center">
              <button
                ref={(el) => {
                  btnRefs.current[i] = el;
                }}
                type="button"
                onClick={() => onSelect(tab.key)}
                aria-label={tab.badge ? `${tab.label} — ${tab.badge} en attente` : tab.label}
                data-flow-key={tab.key}
                aria-current={isActive && !tab.action ? 'page' : undefined}
                aria-haspopup={tab.action ? 'dialog' : undefined}
                className={cn(
                  'relative flex h-11 w-12 items-center justify-center rounded-xl transition-colors duration-200',
                  isActive ? 'text-white' : 'text-mist-400 active:text-white'
                )}
              >
                <span
                  className="transition-transform duration-300 ease-out-soft"
                  style={{
                    transform: isActive ? 'translateY(-3px) scale(1.08)' : 'none',
                    filter: isActive ? 'drop-shadow(0 2px 8px rgba(47,198,212,0.7))' : 'none'
                  }}
                >
                  <Icon name={tab.icon} className="h-5 w-5" strokeWidth={1.5} />
                </span>
                {typeof tab.badge === 'number' && tab.badge > 0 && (
                  <span className="absolute right-1 top-1 min-w-[16px] rounded-full bg-sun-500 px-1 text-center text-2xs font-semibold leading-4 text-ink-950 tabular-nums">
                    {tab.badge}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
