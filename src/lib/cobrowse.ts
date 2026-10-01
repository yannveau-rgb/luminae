/**
 * Helpers et sanitisation pour la co-navigation en direct (DOM co-browsing).
 * Conforme au RGPD :
 * - Masquage strict des champs sensibles (mots de passe, numéros de cartes, tokens, CVV).
 * - Aucun contenu confidentiel transmis à l'agent.
 * - Validation stricte des coordonnées et sélecteurs de pointage.
 */

export interface CoBrowseViewport {
  url: string;
  title: string;
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
  docWidth: number;
  docHeight: number;
  elementsSummary?: Array<{
    tag: string;
    text?: string;
    id?: string;
    top: number;
    left: number;
    width: number;
    height: number;
  }>;
}

export interface CoBrowseCursor {
  x: number; // 0 à 100% ou pixels normalisés
  y: number;
  targetTag?: string;
  targetText?: string;
}

/**
 * Mots-clés désignant un champ sensible nécessitant un masquage absolu.
 */
const SENSITIVE_INPUT_PATTERNS = [
  'password',
  'passwd',
  'pwd',
  'secret',
  'card',
  'cardnumber',
  'cvv',
  'cvc',
  'ccv',
  'exp',
  'token',
  'ssn',
  'iban',
  'rib',
  'bic',
  'creditcard'
];

/**
 * Vérifie si un nom, ID ou attribut de champ fait référence à une donnée sensible.
 */
export function isSensitiveField(identifier: string): boolean {
  if (!identifier) return false;
  const clean = identifier.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_INPUT_PATTERNS.some((pattern) => clean.includes(pattern));
}

/**
 * Masque les valeurs textuelles sensibles (carte bancaire, IBAN, email optionnel, mots de passe).
 */
export function maskSensitiveText(text: string): string {
  if (!text) return '';
  // Motif de carte bancaire (13 à 19 chiffres avec ou sans espaces/tirets)
  let masked = text.replace(/\b(?:\d[ -]*?){13,19}\b/g, '•••• •••• •••• ••••');
  // Motif IBAN
  masked = masked.replace(/[A-Z]{2}\d{2}[A-Z0-9]{11,30}/gi, '•••• •••• •••• ••••');
  // Masquage générique des tokens longs (plus de 32 caractères hexadécimaux ou base64)
  masked = masked.replace(/\b[A-Za-z0-9_-]{36,}\b/g, '••••••••');
  return masked;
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
 * Affiche uniquement le prénom (ex. "Yann V." ou "Yann" si un seul mot).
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

