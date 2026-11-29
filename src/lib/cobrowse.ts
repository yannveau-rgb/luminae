/**
 * Helpers et sanitisation pour la co-navigation en direct (DOM co-browsing).
 * Conforme au RGPD :
 * - Masquage strict des champs sensibles (mots de passe, numéros de cartes, tokens, CVV).
 * - Aucun contenu confidentiel transmis à l'agent.
 * - Validation stricte des coordonnées et sélecteurs de pointage.
 */

export interface CoBrowseElementSummary {
  tag: string;
  text?: string;
  id?: string;
  kind?: 'heading' | 'button' | 'input' | 'masked' | 'link' | 'card' | 'text';
  top: number;
  left: number;
  width: number;
  height: number;
  bg?: string;
  color?: string;
  border?: string;
  radius?: number;
  fontSize?: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
}

export interface CoBrowseViewport {
  url: string;
  title: string;
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
  docWidth: number;
  docHeight: number;
  elementsSummary?: CoBrowseElementSummary[];
}

export interface CoBrowseCursor {
  x: number; // 0 à 100% ou pixels normalisés
  y: number;
  targetTag?: string;
  targetText?: string;
}

/**
 * Motifs reconnus comme sensibles, en deux familles :
 * - sous-chaînes distinctives, cherchées dans l'identifiant « collé » (sans
 *   séparateur ni accent) : « user_password_confirmation », « numéro de carte » ;
 * - mots entiers, pour les sigles courts (exp, tel, pin…) : une sous-chaîne
 *   masquait à tort « Exporter », « Hôtel » ou « Pinterest ».
 */
const SENSITIVE_SUBSTRINGS = [
  'password', 'passwd', 'motdepasse', 'secret', 'cardnumber', 'creditcard', 'debitcard',
  'cartebancaire', 'cartebleue', 'cartedecredit', 'numerodecarte', 'numerocarte',
  'cryptogramme', 'codedesecurite', 'codesecurite', 'securitycode', 'dateexpiration',
  'dateexp', 'expirationdate', 'expirydate', 'securitesociale', 'numerosecu',
  'numerodesecu', 'codepin', 'onetimecode', 'ccnumber', 'ccexp', 'cccsc', 'ccname',
  'cctype', 'iban', 'token', 'telephone'
];

const SENSITIVE_WORDS = new Set([
  'password', 'passwd', 'pwd', 'mdp', 'secret', 'card', 'carte', 'cb', 'cvv', 'cvc', 'ccv',
  'cvn', 'csc', 'exp', 'expiry', 'expiration', 'token', 'ssn', 'iban', 'rib', 'bic', 'otp',
  'pin', '2fa', 'secu', 'nir', 'phone', 'tel', 'telephone', 'mobile'
]);

/**
 * Valeurs de l'attribut HTML `autocomplete` qui désignent une donnée sensible.
 */
export function isSensitiveAutocomplete(value: string): boolean {
  const v = (value || '').toLowerCase().trim();
  return v.startsWith('cc-') || v.includes('current-password') || v.includes('new-password') || v.includes('one-time-code');
}

/**
 * Vérifie si un nom, ID, libellé ou attribut de champ fait référence à une donnée sensible.
 */
export function isSensitiveField(identifier: string): boolean {
  if (!identifier) return false;
  const plain = identifier
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    // « cardNumber » → « card Number » avant de passer en minuscules
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  const glued = plain.replace(/[^a-z0-9]/g, '');
  if (SENSITIVE_SUBSTRINGS.some((pattern) => glued.includes(pattern))) return true;
  return plain.split(/[^a-z0-9]+/).some((word) => SENSITIVE_WORDS.has(word));
}

/**
 * Masque les valeurs textuelles sensibles (carte bancaire, IBAN, email optionnel, mots de passe).
 */
export function maskSensitiveText(text: string): string {
  if (!text) return '';
  // IBAN avec ou sans espaces (« FR76 3000 6000 0112 3456 7890 189 ») : traité
  // avant la carte, sinon ses chiffres seraient masqués par morceaux.
  // Chaque groupe doit contenir un chiffre : « Vol AF12 pour Paris » n'est pas un IBAN.
  let masked = text.replace(
    /\b[A-Z]{2}\d{2}(?: ?(?=[A-Z0-9]{0,3}\d)[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/gi,
    '•••• •••• •••• ••••'
  );
  // Motif de carte bancaire (13 à 19 chiffres avec ou sans espaces/tirets)
  masked = masked.replace(/\b(?:\d[ -]*?){13,19}\b/g, '•••• •••• •••• ••••');
  // Motif IBAN compact
  masked = masked.replace(/[A-Z]{2}\d{2}[A-Z0-9]{11,30}/gi, '•••• •••• •••• ••••');
  // Masquage générique des tokens longs (plus de 32 caractères hexadécimaux ou base64)
  masked = masked.replace(/\b[A-Za-z0-9_-]{36,}\b/g, '••••••••');
  return masked;
}

/**
 * Assainit et filtre la liste des éléments DOM capturés pour le mode Miroir DOM « Zero-Iframe ».
 * Masque systématiquement tout champ sensible (RGPD) et borne la géométrie.
 */
const SAFE_CSS_COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;

function safeCssColor(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return SAFE_CSS_COLOR.test(trimmed) ? trimmed : undefined;
}

export function sanitizeElementsSummary(raw: unknown): CoBrowseElementSummary[] {
  if (!Array.isArray(raw)) return [];
  const allowedKinds = new Set(['heading', 'button', 'input', 'masked', 'link', 'card', 'text']);
  const out: CoBrowseElementSummary[] = [];

  for (const item of raw.slice(0, 90)) {
    if (!item || typeof item !== 'object') continue;
    const el = item as Record<string, unknown>;
    const tag = typeof el.tag === 'string' ? el.tag.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) : 'div';
    const rawId = typeof el.id === 'string' ? el.id.slice(0, 60) : '';
    const rawText = typeof el.text === 'string' ? el.text.slice(0, 140) : '';
    const rawKind = typeof el.kind === 'string' && allowedKinds.has(el.kind) ? (el.kind as CoBrowseElementSummary['kind']) : 'text';

    const sensitive = rawKind === 'masked' || isSensitiveField(rawId) || isSensitiveField(rawText);
    const top = typeof el.top === 'number' && Number.isFinite(el.top) ? Math.max(-2000, Math.min(10000, Math.round(el.top))) : 0;
    const left = typeof el.left === 'number' && Number.isFinite(el.left) ? Math.max(-2000, Math.min(10000, Math.round(el.left))) : 0;
    const width = typeof el.width === 'number' && Number.isFinite(el.width) ? Math.max(4, Math.min(5000, Math.round(el.width))) : 40;
    const height = typeof el.height === 'number' && Number.isFinite(el.height) ? Math.max(4, Math.min(5000, Math.round(el.height))) : 24;
    const radius = typeof el.radius === 'number' && Number.isFinite(el.radius) ? Math.max(0, Math.min(999, Math.round(el.radius))) : undefined;
    const fontSize = typeof el.fontSize === 'number' && Number.isFinite(el.fontSize) ? Math.max(10, Math.min(48, Math.round(el.fontSize))) : undefined;
    const align = el.align === 'center' || el.align === 'right' ? el.align : 'left';

    out.push({
      tag,
      id: sensitive ? undefined : rawId || undefined,
      kind: sensitive ? 'masked' : rawKind,
      text: sensitive ? '🔒 Champ masqué (RGPD)' : maskSensitiveText(rawText),
      top,
      left,
      width,
      height,
      bg: safeCssColor(el.bg),
      color: safeCssColor(el.color),
      border: safeCssColor(el.border),
      radius,
      fontSize,
      bold: Boolean(el.bold),
      align
    });
  }

  return out;
}

/**
 * Normalise et valide les coordonnées de pointage (doivent être comprises entre 0 et 100 %).
 */
export function sanitizeNormalizedCoords(x: number, y: number): { x: number; y: number } {
  const safeX = typeof x === 'number' && !Number.isNaN(x) ? Math.max(0, Math.min(100, x)) : 50;
  const safeY = typeof y === 'number' && !Number.isNaN(y) ? Math.max(0, Math.min(100, y)) : 50;
  return { x: Number(safeX.toFixed(2)), y: Number(safeY.toFixed(2)) };
}

/**
 * Formate le nom d'un conseiller pour le public / visiteur afin de protéger son anonymat.
 * Règle : JAMAIS de nom de famille complet communiqué au visiteur.
 * Affiche uniquement le prénom (ex. "Camille D." ou "Camille" si un seul mot).
 */
export function formatAgentPublicName(fullName?: string | null): string {
  if (!fullName || typeof fullName !== 'string') return 'Votre conseiller';
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Votre conseiller';
  if (parts.length === 1) return parts[0];
  const firstName = parts[0];
  const lastInitial = parts[1][0]?.toUpperCase();
  return lastInitial ? `${firstName} ${lastInitial}.` : firstName;
}



/**
 * URL utilisable pour l'aperçu en cadre : https public uniquement. Le conseiller
 * charge cette adresse depuis son navigateur ; on évite qu'une URL forgée vise
 * son réseau interne (localhost, IP privées, noms internes). `ssrf.ts` n'est pas
 * réutilisable ici : il dépend de `dns`/`net`, modules serveur.
 */
export function isPublicHttpsUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.')) return false; // « localhost », noms de machine internes
  if (host.startsWith('[') || /^[0-9.]+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return false; // littéraux IP
  return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/.test(host);
}
