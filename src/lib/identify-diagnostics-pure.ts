/**
 * Diagnostics purs sur la qualité des appels `window.Luminae.identify()`.
 * Permet de détecter les variables JS non initialisées (`undefined`, `null`, etc.)
 * ou les appels vides et de remonter des alertes lisibles sans bloquer le visiteur.
 */

export type IdentifyIssueCode =
  | 'name_placeholder'
  | 'email_placeholder'
  | 'external_id_placeholder'
  | 'metadata_placeholders'
  | 'invalid_email'
  | 'no_identifier';

const RAW_PLACEHOLDER_TOKEN_RE = /\b(?:undefined|null|nan)\b|\[object\s+object\]/i;

function hasPlaceholderToken(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  return RAW_PLACEHOLDER_TOKEN_RE.test(raw.trim());
}

export function assessIdentifyPayload(
  raw: {
    name?: unknown;
    email?: unknown;
    external_id?: unknown;
    metadata?: unknown;
  },
  cleaned: {
    name: string;
    email: string;
    externalId: string;
  }
): { status: 'ok' | 'incomplete'; issues: IdentifyIssueCode[] } {
  const issues: IdentifyIssueCode[] = [];

  if (hasPlaceholderToken(raw.name)) {
    issues.push('name_placeholder');
  }
  if (hasPlaceholderToken(raw.email)) {
    issues.push('email_placeholder');
  }
  if (hasPlaceholderToken(raw.external_id)) {
    issues.push('external_id_placeholder');
  }

  if (raw.metadata && typeof raw.metadata === 'object' && !Array.isArray(raw.metadata)) {
    const entries = Object.values(raw.metadata as Record<string, unknown>);
    if (entries.some((v) => v === undefined || v === null || hasPlaceholderToken(v))) {
      issues.push('metadata_placeholders');
    }
  }

  if (cleaned.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned.email)) {
    issues.push('invalid_email');
  }

  if (!cleaned.name && !cleaned.email && !cleaned.externalId) {
    issues.push('no_identifier');
  }

  return {
    status: issues.length > 0 ? 'incomplete' : 'ok',
    issues
  };
}

const ISSUE_LABELS: Record<string, string> = {
  name_placeholder: 'Nom contenant une valeur JS non initialisée (undefined / null)',
  email_placeholder: 'E-mail contenant une valeur non initialisée',
  external_id_placeholder: 'Identifiant externe contenant une valeur non initialisée',
  metadata_placeholders: 'Métadonnées contenant des valeurs vides ou undefined',
  invalid_email: 'Format d’adresse e-mail invalide',
  no_identifier: 'Appel identify() sans nom, e-mail ni identifiant externe'
};

export function formatIdentifyIssue(code: string): string {
  return ISSUE_LABELS[code] ?? code;
}
