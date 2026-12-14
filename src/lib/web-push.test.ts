import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto';
import {
  buildVapidAuthHeader,
  encryptWebPushPayload,
  generateVapidKeys,
  validateSubscriptionKeys
} from './web-push.ts';

console.log('--- Test Web Push RFC 8291 (aes128gcm) & VAPID ES256 ---');

// 1. Génération de clés VAPID P-256 et vérification signature ES256
{
  const keys = generateVapidKeys();
  const pubRaw = Buffer.from(keys.publicKey, 'base64url');
  const privRaw = Buffer.from(keys.privateKey, 'base64url');
  assert.equal(pubRaw.length, 65);
  assert.equal(pubRaw[0], 0x04);
  assert.equal(privRaw.length, 32);

  const authHeader = buildVapidAuthHeader(
    'https://fcm.googleapis.com/fcm/send/exemple-id',
    'mailto:support@luminae.app',
    keys.publicKey,
    keys.privateKey,
    1_700_000_000
  );
  assert.ok(authHeader.startsWith('vapid t='));
  const match = /^vapid t=([^,]+), k=(.+)$/.exec(authHeader);
  assert.ok(match);
  assert.equal(match[2], keys.publicKey);

  const [h, p, s] = match[1].split('.');
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'mailto:support@luminae.app');
  assert.equal(claims.exp, 1_700_000_000 + 12 * 3600);

  const pubKeyObj = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: pubRaw.subarray(1, 33).toString('base64url'),
      y: pubRaw.subarray(33, 65).toString('base64url')
    },
    format: 'jwk'
  });
  const sigValid = verify(
    'sha256',
    Buffer.from(`${h}.${p}`),
    { key: pubKeyObj, dsaEncoding: 'ieee-p1363' },
    Buffer.from(s, 'base64url')
  );
  assert.equal(sigValid, true, 'La signature VAPID ES256 doit être vérifiable');
  console.log('✓ Génération VAPID P-256 et signature JWT ES256 vérifiées');
}

// 2. Cycle complet chiffrement / déchiffrement RFC 8291 (aes128gcm)
{
  const uaEcdh = createECDH('prime256v1');
  uaEcdh.generateKeys();
  const p256dh = uaEcdh.getPublicKey().toString('base64url');
  const authSecret = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  const auth = authSecret.toString('base64url');

  assert.equal(validateSubscriptionKeys(p256dh, auth), true);
  assert.equal(validateSubscriptionKeys('invalide', auth), false);

  const message = JSON.stringify({
    title: 'Nouveau message · Camille',
    body: 'Bonjour, j’ai besoin d’aide avec mon accès.',
    url: '/inbox/conv-123'
  });
  const encrypted = encryptWebPushPayload(Buffer.from(message, 'utf8'), p256dh, auth);

  // Décodage côté User-Agent (navigateur / téléphone)
  const salt = encrypted.subarray(0, 16);
  const rs = encrypted.readUInt32BE(16);
  assert.equal(rs, 4096);
  const idlen = encrypted[20];
  assert.equal(idlen, 65);
  const asPublic = encrypted.subarray(21, 21 + idlen);
  const ciphertext = encrypted.subarray(21 + idlen, encrypted.length - 16);
  const authTag = encrypted.subarray(encrypted.length - 16);

  const shared = uaEcdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'ascii'), uaEcdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12));

  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  assert.equal(decrypted[decrypted.length - 1], 0x02);
  const decodedJson = decrypted.subarray(0, decrypted.length - 1).toString('utf8');
  assert.equal(decodedJson, message);
  console.log('✓ Chiffrement et déchiffrement RFC 8291 (aes128gcm) validés');
}
