/**
 * Helpers purs pour les traces de décision (« Pourquoi cette réponse ? »)
 * et l'isolation stricte des champs internes vis-à-vis du widget visiteur.
 */

export function stripInternalMessageFields<T extends Record<string, unknown>>(msg: T): Omit<T, 'decision_trace'> {
  if (!msg || typeof msg !== 'object') return msg;
  const copy = { ...msg };
  delete copy.decision_trace;
  return copy;
}

const ESCALATION_LABELS: Record<string, string> = {
  rule_transfer: 'Règle « Quand -> Alors » de transfert',
  explicit: 'Demande explicite de parler à un conseiller',
  no_match: 'Aucun article suffisamment pertinent trouvé dans la base',
  ai_down: 'Moteur IA ou recherche momentanément indisponible',
  ai_disabled: 'Moteur IA désactivé sur cet assistant',
  offline: 'Équipe hors horaires (mode repli)',
  budget_cap: 'Plafond de budget IA atteint'
};

export function formatEscalationReason(reason: string | null | undefined): string {
  const key = (reason ?? '').trim();
  if (!key) return 'Transfert au conseiller';
  if (key.startsWith('rule:')) {
    return `Règle appliquée (${key.slice(5)})`;
  }
  return ESCALATION_LABELS[key] ?? key;
}
