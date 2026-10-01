/**
 * Utilitaires de sécurité cryptographique.
 */
import crypto from 'crypto';

/**
 * Comparaison stricte à temps constant de deux chaînes de caractères.
 * Prévient les attaques par analyse temporelle (timing attacks) sur les secrets et jetons.
 */
export function constantTimeCompare(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
