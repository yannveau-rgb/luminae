import assert from 'node:assert/strict';
import { anonymizeIp, clientIp, isDisposableEmail } from './rate-limit.ts';

console.log('--- Test Rate Limit & Détection IP (clientIp) ---');

// 1. x-vercel-forwarded-for prioritaire sur Vercel, ignoré hors Vercel
{
  const prevVercel = process.env.VERCEL;
  try {
    process.env.VERCEL = '1';
    const req = new Request('http://localhost', {
      headers: {
        'x-vercel-forwarded-for': '203.0.113.195',
        'x-forwarded-for': '198.51.100.1, 10.0.0.1',
        'x-real-ip': '192.0.2.1'
      }
    });
    assert.equal(clientIp(req), '203.0.113.195', 'x-vercel-forwarded-for doit être prioritaire sur Vercel');

    delete process.env.VERCEL;
    assert.equal(clientIp(req), '198.51.100.1', 'x-vercel-forwarded-for doit être ignoré hors Vercel');
  } finally {
    if (prevVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = prevVercel;
    }
  }
  console.log('✓ x-vercel-forwarded-for prioritaire sur Vercel et ignoré hors Vercel');
}

// 2. x-forwarded-for si pas de x-vercel-forwarded-for
{
  const req = new Request('http://localhost', {
    headers: {
      'x-forwarded-for': '198.51.100.42, 10.0.0.1',
      'x-real-ip': '192.0.2.1'
    }
  });
  assert.equal(clientIp(req), '198.51.100.42', 'Première IP de x-forwarded-for retenue');
  console.log('✓ Première IP de x-forwarded-for retenue');
}

// 3. x-real-ip en fallback
{
  const req = new Request('http://localhost', {
    headers: {
      'x-real-ip': '192.0.2.99'
    }
  });
  assert.equal(clientIp(req), '192.0.2.99', 'x-real-ip utilisé en fallback');
  console.log('✓ x-real-ip utilisé en fallback');
}

// 4. inconnu si aucun header
{
  const req = new Request('http://localhost');
  assert.equal(clientIp(req), 'inconnu', 'Fallback à "inconnu"');
  console.log('✓ Fallback à "inconnu" si aucun en-tête');
}

// 5. Anonymisation IP (RGPD masquage du dernier octet IPv4 & préfixe IPv6)
{
  assert.equal(anonymizeIp('203.0.113.195'), '203.0.113.0', 'Masquage du dernier octet IPv4');
  assert.equal(anonymizeIp('2001:0db8:85a3:0000:0000:8a2e:0370:7334'), '2001:0db8:85a3::', 'Masquage IPv6');
  assert.equal(anonymizeIp('inconnu'), 'inconnu', 'Conserve inconnu');
  assert.equal(isDisposableEmail('test@yopmail.com'), true, 'Détecte e-mail jetable yopmail');
  assert.equal(isDisposableEmail('contact@entreprise.fr'), false, 'Autorise e-mail légitime');
  console.log('✓ Anonymisation IP RGPD et détection e-mails jetables');
}

console.log('✓ Tous les tests rate-limit clientIp passent avec succès.');
