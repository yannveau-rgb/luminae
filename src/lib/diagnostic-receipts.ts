/**
 * Extrait les accusés de réception/lecture (`diagnostic._receipts`) tout en
 * renvoyant un instantané `diagnostic` propre (ou `null` s'il ne contenait que `_receipts`).
 */
export function extractDiagnosticReceipts<T extends Record<string, unknown> | null | undefined>(rawDiag: T): {
  diagnostic: Record<string, unknown> | null;
  receipts: { delivered_at: string | null; read_at: string | null };
} {
  const receipts: { delivered_at: string | null; read_at: string | null } = {
    delivered_at: null,
    read_at: null
  };
  if (!rawDiag || typeof rawDiag !== 'object' || Array.isArray(rawDiag)) {
    return { diagnostic: null, receipts };
  }
  const obj = rawDiag as Record<string, unknown>;
  if (obj._receipts && typeof obj._receipts === 'object' && !Array.isArray(obj._receipts)) {
    const rec = obj._receipts as Record<string, unknown>;
    receipts.delivered_at = typeof rec.delivered_at === 'string' ? rec.delivered_at : null;
    receipts.read_at = typeof rec.read_at === 'string' ? rec.read_at : null;
  }
  if (!('_receipts' in obj)) {
    return { diagnostic: obj, receipts };
  }
  const rest = { ...obj };
  delete rest._receipts;
  return {
    diagnostic: Object.keys(rest).length > 0 ? rest : null,
    receipts
  };
}
