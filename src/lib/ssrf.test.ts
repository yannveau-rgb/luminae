import assert from 'node:assert/strict';
import { isPrivateOrReservedIp, validateSafeUrl } from './ssrf.ts';

console.log('--- Test SSRF & Protection Réseau Interne ---');

// 1. Tests des adresses IPv4 privées et réservées
assert.equal(isPrivateOrReservedIp('127.0.0.1'), true, '127.0.0.1 doit être bloqué');
assert.equal(isPrivateOrReservedIp('127.123.45.67'), true, 'plage 127.0.0.0/8 doit être bloquée');
assert.equal(isPrivateOrReservedIp('10.0.0.1'), true, '10.0.0.0/8 privé doit être bloqué');
assert.equal(isPrivateOrReservedIp('172.16.0.1'), true, '172.16.0.0/12 privé doit être bloqué');
assert.equal(isPrivateOrReservedIp('172.31.255.255'), true, '172.31.255.255 privé doit être bloqué');
assert.equal(isPrivateOrReservedIp('192.168.1.1'), true, '192.168.0.0/16 privé doit être bloqué');
assert.equal(isPrivateOrReservedIp('169.254.169.254'), true, 'Métadonnées cloud 169.254.169.254 doit être bloqué');
assert.equal(isPrivateOrReservedIp('100.64.0.1'), true, 'CGNAT 100.64.0.0/10 doit être bloqué');
assert.equal(isPrivateOrReservedIp('0.0.0.0'), true, '0.0.0.0 doit être bloqué');

// 2. Notations alternatives d'adresses IP (contournements classiques)
assert.equal(isPrivateOrReservedIp('2130706433'), true, 'Décimal brut 2130706433 (127.0.0.1) doit être bloqué');
assert.equal(isPrivateOrReservedIp('0x7f000001'), true, 'Hexadécimal 0x7f000001 (127.0.0.1) doit être bloqué');

// 3. Tests IPv6
assert.equal(isPrivateOrReservedIp('::1'), true, 'IPv6 loopback ::1 doit être bloqué');
assert.equal(isPrivateOrReservedIp('::'), true, 'IPv6 unspecified :: doit être bloqué');
assert.equal(isPrivateOrReservedIp('fe80::1'), true, 'IPv6 link-local fe80:: doit être bloqué');
assert.equal(isPrivateOrReservedIp('fc00::1'), true, 'IPv6 ULA fc00:: doit être bloqué');
assert.equal(isPrivateOrReservedIp('fd12:3456:789a::1'), true, 'IPv6 ULA fd00:: doit être bloqué');
assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true, 'IPv4-mapped IPv6 vers 127.0.0.1 doit être bloqué');
assert.equal(isPrivateOrReservedIp('::ffff:169.254.169.254'), true, 'IPv4-mapped IPv6 vers métadonnées doit être bloqué');
assert.equal(isPrivateOrReservedIp('::ffff:7f00:1'), true, 'IPv4-mapped IPv6 hexadécimal ::ffff:7f00:1 doit être bloqué');
assert.equal(isPrivateOrReservedIp('::ffff:a9fe:a9fe'), true, 'IPv4-mapped IPv6 hexadécimal ::ffff:a9fe:a9fe doit être bloqué');
assert.equal(isPrivateOrReservedIp('64:ff9b::127.0.0.1'), true, 'NAT64 64:ff9b:: doit être bloqué');
assert.equal(isPrivateOrReservedIp('2002:7f00:1::'), true, '6to4 2002:: doit être bloqué');

// 4. Adresses publiques légitimes (doivent être autorisées)
assert.equal(isPrivateOrReservedIp('8.8.8.8'), false, '8.8.8.8 doit être autorisé');
assert.equal(isPrivateOrReservedIp('1.1.1.1'), false, '1.1.1.1 doit être autorisé');
assert.equal(isPrivateOrReservedIp('104.26.10.123'), false, 'IP publique Cloudflare doit être autorisée');
assert.equal(isPrivateOrReservedIp('::ffff:808:808'), false, 'IPv4-mapped IPv6 publique (8.8.8.8) doit être autorisée');

// 5. Validation des URLs complètes (asynchrone)
async function testUrls() {
  const localRes = await validateSafeUrl('http://127.0.0.1:8080/admin', { allowHttp: true });
  assert.equal(localRes.safe, false, 'URL vers 127.0.0.1 doit être rejetée');

  const v6MappedLoopback = await validateSafeUrl('http://[::ffff:127.0.0.1]/', { allowHttp: true });
  assert.equal(v6MappedLoopback.safe, false, 'URL vers [::ffff:127.0.0.1] normalisée en hex doit être rejetée');

  const metaRes = await validateSafeUrl('http://169.254.169.254/latest/meta-data/', { allowHttp: true });
  assert.equal(metaRes.safe, false, 'URL vers métadonnées cloud doit être rejetée');

  const localhostRes = await validateSafeUrl('http://localhost:3000/api', { allowHttp: true });
  assert.equal(localhostRes.safe, false, 'URL vers localhost doit être rejetée');

  const credsRes = await validateSafeUrl('https://admin:pass@example.com/');
  assert.equal(credsRes.safe, false, 'URL avec identifiants doit être rejetée');

  const portRes = await validateSafeUrl('https://example.com:8443/');
  assert.equal(portRes.safe, false, 'URL avec port non standard doit être rejetée');

  const badProtoRes = await validateSafeUrl('file:///etc/passwd');
  assert.equal(badProtoRes.safe, false, 'Protocole file: doit être rejeté');

  const validRes = await validateSafeUrl('https://cloudflare.com');
  assert.equal(validRes.safe, true, 'https://cloudflare.com doit être autorisée');

  console.log('✓ Tous les tests SSRF passent avec succès (24 assertions)');
}

testUrls();
