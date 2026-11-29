import { createHmac, randomBytes } from 'node:crypto';

/** Validité des identifiants TURN éphémères : une heure couvre largement un appel. */
const TURN_TTL_SECONDS = 3600;

/**
 * Construit la liste ICE servie aux clients (STUN + TURN éventuel). Les secrets
 * TURN restent côté serveur : le client ne reçoit que des identifiants à durée
 * limitée (schéma « TURN REST API », compatible coturn et la plupart des
 * fournisseurs), jamais le secret partagé.
 */
export function buildIceServers(): { urls: string | string[]; username?: string; credential?: string }[] {
  const iceServers: { urls: string | string[]; username?: string; credential?: string }[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];

  const urls = (process.env.TURN_URLS ?? '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^turns?:/.test(u));
  if (urls.length === 0) return iceServers;

  const secret = (process.env.TURN_SECRET ?? '').trim();
  if (secret) {
    const expiry = Math.floor(Date.now() / 1000) + TURN_TTL_SECONDS;
    // Suffixe aléatoire : évite que deux appels partagent le même couple d'identifiants.
    const username = `${expiry}:${randomBytes(6).toString('hex')}`;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    iceServers.push({ urls, username, credential });
    return iceServers;
  }

  const username = (process.env.TURN_USERNAME ?? '').trim();
  const credential = (process.env.TURN_CREDENTIAL ?? '').trim();
  if (username && credential) iceServers.push({ urls, username, credential });
  return iceServers;
}
