'use client';

/**
 * Système de design « Lumen » — primitives partagées du back-office.
 *
 * Objectif : une seule implémentation par composant, des états explicites
 * (chargement, erreur, succès, vide) et des tokens centralisés. Les panneaux
 * historiques importent encore `./parts`, qui réexporte ces primitives : il n'y
 * a donc qu'un seul rendu possible pour un bouton ou un champ.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { Icon } from '@/components/icons';

/* ── Tokens ──────────────────────────────────────────────────────────────── */

export const inputCls =
  'w-full rounded-lg border border-mist-300 bg-white px-3 py-2 text-ui text-ink shadow-card outline-none transition duration-150 ease-out-soft placeholder:text-ink-400/80 hover:border-mist-400 focus:border-lagoon-500 focus:ring-[3px] focus:ring-lagoon-500/15 disabled:cursor-not-allowed disabled:bg-mist-100 disabled:text-ink-400 disabled:shadow-none aria-[invalid=true]:border-coral-500 aria-[invalid=true]:ring-coral-500/15';

export const textareaCls = cn(inputCls, 'min-h-[76px] resize-y leading-relaxed');

export const selectCls = cn(inputCls, 'cursor-pointer pr-8');

// Pression tactile instantanée et retour élastique inspirés de UI Moments
// (styles de relief, balayage lumineux et courbe ressort dans globals.css).
const buttonBase =
  'btn-moment inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium disabled:pointer-events-none disabled:opacity-50';

const buttonVariants = {
  primary: 'btn-moment-primary',
  secondary: 'btn-moment-secondary',
  ghost: 'btn-moment-ghost',
  danger: 'btn-moment-danger',
  dangerGhost: 'btn-moment-danger-ghost'
} as const;

const buttonSizes = {
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3.5 text-ui',
  lg: 'h-10 px-4 text-sm'
} as const;

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof buttonVariants;
  size?: keyof typeof buttonSizes;
  loading?: boolean;
}) {
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={cn(buttonBase, buttonVariants[variant], buttonSizes[size], className)}
    >
      {loading && <Spinner className="h-3.5 w-3.5" />}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block animate-spin rounded-full border-2 border-current border-t-transparent', className ?? 'h-4 w-4')}
    />
  );
}

/** Bouton icône carré, sans texte : le libellé passe par `aria-label`. */
export function IconButton({
  label,
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      // Un bouton-icône ne soumet jamais un formulaire : sans ce `type`, il
      // devenait « submit » dans un <form> (l'éditeur de workflows
      // enregistrait et se fermait au lieu de retirer une action).
      type="button"
      {...props}
      aria-label={label}
      title={props.title ?? label}
      className={cn(
        'btn-moment-icon inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-500 hover:bg-mist-200/70 hover:text-ink disabled:opacity-40',
        className
      )}
    >
      {children}
    </button>
  );
}

/* ── Structure de page ───────────────────────────────────────────────────── */

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  badge
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  badge?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {/* ink-500 et non ink-400 : sur le fond mist-100 de la page, ink-400
            tombe à 4,3:1 en 11 px, sous le seuil AA. */}
        {eyebrow && <p className="mb-1.5 text-2xs font-semibold uppercase tracking-[0.1em] text-ink-500">{eyebrow}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-title font-semibold text-ink">{title}</h1>
          {badge}
        </div>
        {description && <p className="mt-1 max-w-2xl text-ui text-ink-500">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Bloc de contenu principal. Volontairement sobre : une bordure, pas d'ombre lourde. */
export function Card({
  children,
  className,
  as: Tag = 'div'
}: {
  children: React.ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'article' | 'li';
}) {
  return <Tag className={cn('rounded-xl border border-mist-300/70 bg-white shadow-card', className)}>{children}</Tag>;
}

/** Section titrée à l'intérieur d'une page (formulaire, liste, réglages). */
export function Section({
  title,
  description,
  actions,
  icon,
  children,
  className,
  contentClassName
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <Card as="section" className={cn('overflow-hidden', className)}>
      <div className="flex flex-col gap-2 border-b border-mist-200 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          {icon && <span className="mt-0.5 text-ink-400">{icon}</span>}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight text-ink">{title}</h2>
            {description && <p className="mt-0.5 text-xs leading-relaxed text-ink-500">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      <div className={cn('px-4 py-4 sm:px-5', contentClassName)}>{children}</div>
    </Card>
  );
}

/* ── Champs ──────────────────────────────────────────────────────────────── */

export function Field({
  label,
  hint,
  error,
  required,
  htmlFor,
  children,
  className
}: {
  label: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('block', className)}>
      <label htmlFor={htmlFor} className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-ink-700">
        <span>{label}</span>
        {required && (
          <span className="text-coral-600" aria-hidden>
            *
          </span>
        )}
        {hint && <InfoHint text={hint} />}
      </label>
      {children}
      {error && <p className="mt-1.5 text-2xs font-medium text-coral-600">{error}</p>}
    </div>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(inputCls, props.className)} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(textareaCls, props.className)} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(selectCls, props.className)} />;
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-1">
      <div className="min-w-0">
        <label htmlFor={id} className="text-ui font-medium text-ink">
          {label}
        </label>
        {description && <p className="mt-0.5 text-2xs text-ink-500">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'group relative mt-0.5 h-5 w-9 shrink-0 rounded-full shadow-inner transition-colors duration-300 ease-out-soft disabled:opacity-50',
          checked ? 'bg-lagoon-600' : 'bg-mist-400 hover:bg-mist-500'
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all duration-300 ease-spring group-hover:ring-4 group-hover:ring-lagoon-500/15 group-active:w-5',
            checked ? 'left-[18px] group-active:left-[14px]' : 'left-0.5'
          )}
        />
      </button>
    </div>
  );
}

/** Aide contextuelle accessible (survol, focus clavier, clic sur mobile), rendue en portail pour éviter le rognage sur mobile. */
export function InfoHint({ text, label = 'Aide' }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function updatePosition() {
      const btn = btnRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const width = 240;
      const margin = 12;
      const left = Math.max(margin, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - margin));
      const above = rect.bottom + 120 > window.innerHeight && rect.top > 120;
      setCoords({
        top: above ? rect.top - 6 : rect.bottom + 6,
        left,
        above
      });
    }
    updatePosition();
    function onDocPointer(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', onDocPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  return (
    <span ref={ref} className="relative inline-flex">
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-ink-400 transition-colors hover:text-lagoon-600"
      >
        <Icon name="info" className="h-3.5 w-3.5" />
      </button>
      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            role="tooltip"
            style={{
              top: coords.top,
              left: coords.left,
              transform: coords.above ? 'translateY(-100%)' : undefined
            }}
            className="fixed z-[90] w-60 animate-pop-in rounded-lg bg-ink-950 px-2.5 py-2 text-2xs font-normal normal-case tracking-normal text-mist-200 shadow-pop"
          >
            {text}
          </span>,
          document.body
        )}
    </span>
  );
}

/* ── Retours d'état ──────────────────────────────────────────────────────── */

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'ai';

const badgeTones: Record<BadgeTone, string> = {
  neutral: 'border-mist-300/80 bg-mist-100 text-ink-600',
  success: 'border-lagoon-200/80 bg-lagoon-50 text-lagoon-700',
  warning: 'border-sun-300/60 bg-sun-50 text-sun-700',
  danger: 'border-coral-300/70 bg-coral-50 text-coral-600',
  info: 'border-aurora-300/60 bg-aurora-100/70 text-aurora-600',
  ai: 'border-aurora-300/60 bg-white text-aurora-600'
};

export function Badge({
  tone = 'neutral',
  children,
  dot,
  className
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-2xs font-medium',
        badgeTones[tone],
        className
      )}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

const noticeTones = {
  ok: 'border-lagoon-200/80 bg-lagoon-50 text-lagoon-700',
  error: 'border-coral-300/70 bg-coral-50 text-coral-600',
  warn: 'border-sun-300/60 bg-sun-50 text-sun-700',
  info: 'border-mist-300 bg-mist-50 text-ink-600'
} as const;

const noticeIcons = { ok: 'check', error: 'alert', warn: 'alert', info: 'info' } as const;

export function Notice({
  kind,
  title,
  children,
  action
}: {
  kind: keyof typeof noticeTones;
  title?: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-relaxed animate-fade-in', noticeTones[kind])}
    >
      <Icon name={noticeIcons[kind]} className="mt-px h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-xl bg-mist-50 px-6 py-12 text-center', className)}>
      {icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-mist-300/70 bg-white text-ink-400 shadow-card">
          {icon}
        </div>
      )}
      <p className="text-ui font-semibold text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-500">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-mist-200/80', className)} />;
}

export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 rounded-xl border border-mist-300/70 bg-white p-5 shadow-card">
      <Skeleton className="h-3.5 w-1/3" />
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

export function SkeletonRow() {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-mist-300/70 bg-white p-4 shadow-card">
      <Skeleton className="h-9 w-9 rounded-full" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3 w-1/3" />
        <Skeleton className="h-2.5 w-2/3" />
      </div>
    </div>
  );
}

export function SkeletonList({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonRow key={i} />
      ))}
    </div>
  );
}

/* ── Barre d'enregistrement ──────────────────────────────────────────────── */

/**
 * Barre d'action collante : n'apparaît que lorsque des modifications sont en
 * attente, ce qui évite les boutons « Enregistrer » redondants partout.
 */
export function SaveBar({
  dirty,
  busy,
  onSave,
  onReset,
  label = 'Enregistrer',
  hint,
  error
}: {
  dirty: boolean;
  busy?: boolean;
  onSave: () => void;
  onReset?: () => void;
  label?: string;
  hint?: string;
  error?: string | null;
}) {
  if (!dirty && !error) return null;
  return (
    // `--flow-offset` est posé par la coquille quand la barre d'onglets mobile
    // flotte en bas : la barre d'enregistrement se colle au-dessus, pas dessous.
    <div className="sticky bottom-[var(--flow-offset,0px)] z-20 -mx-4 mt-6 animate-slide-up border-t border-mist-300 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className={cn('text-xs', error ? 'font-medium text-coral-600' : 'text-ink-500')}>
          {error ?? hint ?? 'Modifications non enregistrées.'}
        </p>
        <div className="flex items-center gap-2 self-end sm:self-auto">
          {onReset && (
            <Button size="sm" onClick={onReset} disabled={busy}>
              Annuler
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={onSave} loading={busy} disabled={!dirty}>
            {label}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ── Modale ──────────────────────────────────────────────────────────────── */

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md'
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  // `onClose` est souvent une fonction en ligne, recréée à chaque rendu : en
  // dépendance de l'effet, elle relançait le focus sur le panneau à chaque
  // frappe et volait le focus du champ en cours de saisie.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-6">
      <div className="absolute inset-0 animate-fade-in bg-ink-950/40 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          'relative z-10 flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-mist-300 bg-white shadow-panel outline-none animate-slide-up sm:rounded-2xl',
          size === 'sm' && 'sm:max-w-md',
          size === 'md' && 'sm:max-w-xl',
          size === 'lg' && 'sm:max-w-3xl'
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-mist-200 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-ink">{title}</h2>
            {description && <p className="mt-1 text-xs leading-relaxed text-ink-500">{description}</p>}
          </div>
          <IconButton label="Fermer" onClick={onClose}>
            <Icon name="close" />
          </IconButton>
        </div>
        <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-4', !footer && 'pb-[max(1rem,env(safe-area-inset-bottom))]')}>{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-mist-200 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Onglets ─────────────────────────────────────────────────────────────── */

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className
}: {
  tabs: { key: T; label: string; count?: number }[];
  value: T;
  onChange: (key: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cn(
        'flex w-full flex-wrap gap-1 rounded-xl bg-mist-200/70 p-1 sm:inline-flex sm:w-auto sm:flex-nowrap sm:gap-0.5 sm:rounded-lg sm:p-0.5',
        className
      )}
    >
      {tabs.map((t) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.key)}
            className={cn(
              'flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium sm:h-7 sm:min-h-0 sm:shrink-0 sm:rounded-md sm:py-0',
              active
                ? 'bg-white text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_1px_2px_rgba(8,22,36,0.08)]'
                : 'text-ink-500 hover:bg-white/50 hover:text-ink'
            )}
          >
            {t.label}
            {typeof t.count === 'number' && (
              <span className={cn('rounded px-1 text-2xs font-semibold tabular-nums', active ? 'bg-mist-100 text-ink-600' : 'text-ink-400')}>
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
