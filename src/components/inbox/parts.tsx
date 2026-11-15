'use client';

/** Petits éléments partagés de la boîte de réception agent haute performance. */

import { cn, formatDay, initials } from '@/lib/utils';
import type { ConversationStatus } from '@/lib/types';

const STATUS_STYLES: Record<ConversationStatus, string> = {
  bot: 'border-aurora-300/60 bg-aurora-100/60 text-aurora-600',
  waiting: 'border-sun-300/60 bg-sun-50 text-sun-700',
  assigned: 'border-lagoon-200/80 bg-lagoon-50 text-lagoon-700',
  resolved: 'border-mist-300/80 bg-mist-100 text-ink-600'
};

const STATUS_TEXT: Record<ConversationStatus, string> = {
  bot: 'Bot Lumi',
  waiting: 'En attente',
  assigned: 'En cours',
  resolved: 'Résolue'
};

export function StatusBadge({ status, className }: { status: ConversationStatus; className?: string }) {
  return (
    <span
      className={cn(
        // Le libellé porte l'information ; la pastille ne fait que la doubler.
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-2xs font-medium',
        STATUS_STYLES[status] ?? STATUS_STYLES.resolved,
        className
      )}
    >
      <span
        className={cn(
          'h-1.5 w-1.5 shrink-0 rounded-full',
          status === 'bot' && 'bg-aurora-500',
          status === 'waiting' && 'bg-sun-500',
          status === 'assigned' && 'bg-lagoon-500',
          status === 'resolved' && 'bg-ink-400'
        )}
      />
      {STATUS_TEXT[status] ?? status}
    </span>
  );
}

export function Avatar({
  name,
  url,
  size = 32,
  className,
  online
}: {
  name: string | null;
  url?: string | null;
  size?: number;
  className?: string;
  online?: boolean;
}) {
  const style = { width: size, height: size };
  return (
    <div className="relative shrink-0" style={style}>
      {url ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={url}
          alt={name ?? 'Avatar'}
          style={style}
          className={cn('shrink-0 rounded-full object-cover ring-1 ring-black/5', className)}
        />
      ) : (
        <div
          style={style}
          className={cn(
            'flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-ink-700 to-ink-900 font-display font-bold text-white shadow-sm',
            className
          )}
        >
          <span style={{ fontSize: Math.max(10, size * 0.38) }}>{initials(name)}</span>
        </div>
      )}
      {online && (
        <span
          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-lagoon-500 ring-2 ring-white"
          title="En ligne"
        />
      )}
    </div>
  );
}

export function DayDivider({ iso }: { iso: string }) {
  return (
    <div className="my-4 flex items-center gap-3" role="separator">
      <div className="h-px flex-1 bg-mist-300/80" />
      <span className="rounded-full border border-mist-300/80 bg-white px-2.5 py-0.5 text-2xs font-medium text-ink-500 shadow-card">
        {formatDay(iso)}
      </span>
      <div className="h-px flex-1 bg-mist-300/80" />
    </div>
  );
}

export function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    // lagoon-600 (blanc à 5,2:1) : « à lire », pas une alerte ; pas de
    // clignotement permanent, la graisse du nom signale déjà le non-lu.
    <span
      className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-lagoon-600 px-1 text-2xs font-semibold text-white tabular-nums"
      aria-label={`${count} message${count > 1 ? 's' : ''} non lu${count > 1 ? 's' : ''}`}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}