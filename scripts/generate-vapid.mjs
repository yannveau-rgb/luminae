#!/usr/bin/env node
/**
 * Génère une paire de clés VAPID P-256 pour les notifications Web Push mobiles & bureau.
 * Usage : node scripts/generate-vapid.mjs
 */
import { generateKeyPairSync } from 'node:crypto';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = privateKey.export({ format: 'jwk' });
const x = Buffer.from(jwk.x, 'base64url');
const y = Buffer.from(jwk.y, 'base64url');
const publicKey = Buffer.concat([Buffer.from([0x04]), x, y]).toString('base64url');

console.log('# À ajouter dans .env.local et dans les variables d’environnement Vercel :');
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
console.log('VAPID_SUBJECT=mailto:support@votre-domaine.fr');
