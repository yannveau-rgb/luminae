import assert from 'node:assert/strict';
import { clientIp } from './rate-limit.ts';

console.log('--- Test Rate Limit & Détection IP (clientIp) ---');

// 1. x-vercel-forwarded-for prioritaire
{
  const req = new Request('http://localhost', {
    headers: {
      'x-vercel-forwarded-for': '203.0.113.195',
      'x-forwarded-for': '198.51.100.1, 10.0.0.1',
      'x-real-ip': '192.0.2.1'
    }
  });
  assert.equal(clientIp(req), '203.0.113.195', 'x-vercel-forwarded-for doit être prioritaire');
  console.log('✓ x-vercel-forwarded-for prioritaire');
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

console.log('✓ Tous les tests rate-limit clientIp passent avec succès.');
