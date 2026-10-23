'use client';

/**
 * Compatibilité : les panneaux historiques importent leurs primitives ici.
 * Tout est désormais implémenté dans `@/components/ui` — un seul bouton, un seul
 * champ, une seule carte dans toute l'application.
 */

import { cn } from '@/lib/utils';
import { Button, Card as UiCard, Field as UiField, Notice } from '@/components/ui';
import { usePageChrome } from './page-chrome';

export { EmptyState, SkeletonCard, SkeletonList, SkeletonRow, inputCls } from '@/components/ui';

/** Carte de contenu : conserve le rembourrage par défaut des anciens panneaux. */
export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  const hasOwnPadding = /(^|\s)(p|px|py|pt|pb|pl|pr)-/.test(className ?? '');
  return <UiCard className={cn(!hasOwnPadding && 'p-5', className)}>{children}</UiCard>;
}

/**
 * Ancien en-tête de panneau. Le titre de page est maintenant porté par la
 * coquille (`PageHeader`) : dans ce contexte, l'en-tête local n'est plus rendu
 * pour éviter un doublon. Hors coquille, il reste utilisable.
 */
export function SectionHeader({
  title,
  description
}: {
  title: string;
  description?: string;
  badge?: string;
}) {
  const inWorkspace = usePageChrome();
  if (inWorkspace) return null;
  return (
    <header className="mb-6">
      <h1 className="font-display text-xl font-bold tracking-tight text-ink">{title}</h1>
      {description && <p className="mt-1 text-[13px] leading-relaxed text-ink-500">{description}</p>}
    </header>
  );
}

export function Field({
  label,
  hint,
  children,
  required
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <UiField label={label} hint={hint} required={required}>
      {children}
    </UiField>
  );
}

export function SaveButton({ busy, label = 'Enregistrer' }: { busy: boolean; label?: string }) {
  return (
    <Button type="submit" variant="primary" loading={busy} disabled={busy}>
      {busy ? 'Enregistrement…' : label}
    </Button>
  );
}

export function FormNotice({ kind, text }: { kind: 'ok' | 'error' | 'warn'; text: string | null }) {
  if (!text) return null;
  return <Notice kind={kind}>{text}</Notice>;
}
