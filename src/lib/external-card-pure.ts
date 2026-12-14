/**
 * Helpers purs pour la carte métier externe (iframe) dans la fiche visiteur.
 */

export interface ExternalVisitorCardConfig {
  enabled: boolean;
  title: string;
  url_template: string;
  height: number;
}

export const DEFAULT_EXTERNAL_VISITOR_CARD: ExternalVisitorCardConfig = {
  enabled: false,
  title: 'Fiche métier externe',
  url_template: '',
  height: 280
};

export function normalizeExternalVisitorCard(raw: unknown): ExternalVisitorCardConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_EXTERNAL_VISITOR_CARD };
  }
  const r = raw as Record<string, unknown>;
  const enabled = Boolean(r.enabled);
  const title =
    typeof r.title === 'string' && r.title.trim()
      ? r.title.trim().slice(0, 80)
      : DEFAULT_EXTERNAL_VISITOR_CARD.title;
  const url_template =
    typeof r.url_template === 'string' ? r.url_template.trim().slice(0, 500) : '';
  const rawHeight = Number(r.height);
  const height = Number.isFinite(rawHeight)
    ? Math.max(160, Math.min(600, Math.round(rawHeight)))
    : DEFAULT_EXTERNAL_VISITOR_CARD.height;

  return {
    enabled,
    title,
    url_template,
    height
  };
}

/**
 * Interpole une URL HTTPS de carte externe avec encodage URL strict des variables.
 * Variables supportées : {{visitor_id}}, {{external_id}}, {{email}}, {{conversation_id}}.
 * Retourne `null` si l'URL n'est pas en HTTPS ou invalide.
 */
export function buildExternalCardUrl(
  template: string,
  vars: {
    visitorId?: string | null;
    externalId?: string | null;
    email?: string | null;
    conversationId?: string | null;
  }
): string | null {
  const raw = (template ?? '').trim();
  if (!raw || !raw.toLowerCase().startsWith('https://')) return null;

  const map: Record<string, string> = {
    visitor_id: vars.visitorId ?? '',
    external_id: vars.externalId ?? '',
    email: vars.email ?? '',
    conversation_id: vars.conversationId ?? ''
  };

  const interpolated = raw.replace(
    /\{\{\s*(visitor_id|external_id|email|conversation_id)\s*\}\}/gi,
    (_m, key: string) => encodeURIComponent(map[key.toLowerCase()] ?? '')
  );

  try {
    const u = new URL(interpolated);
    if (u.protocol !== 'https:' || !u.hostname) return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}
