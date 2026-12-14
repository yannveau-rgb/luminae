import assert from 'node:assert/strict';
import {
  extractBearerApiKey,
  generateRawApiKey,
  hashApiKey,
  hasRequiredScope,
  normalizeApiKeyScopes
} from './api-keys-pure.ts';
import { buildExternalCardUrl, normalizeExternalVisitorCard } from './external-card-pure.ts';
import { parseMarkdownMedia } from './markdown-media.ts';

console.log('--- Tests Lot 6 (API Keys REST, Carte externe visiteur, Médias vidéo articles) ---');

// 1. Clés API REST (`lum_sk_...`)
{
  const gen = generateRawApiKey();
  assert.ok(gen.rawKey.startsWith('lum_sk_'));
  assert.equal(gen.prefix, gen.rawKey.slice(0, 14));
  assert.equal(gen.hash, hashApiKey(gen.rawKey));
  assert.equal(gen.hash.length, 64);

  assert.equal(extractBearerApiKey(`Bearer ${gen.rawKey}`), gen.rawKey);
  assert.equal(extractBearerApiKey('Bearer invalid_token'), null);
  assert.equal(extractBearerApiKey(null), null);

  assert.deepEqual(normalizeApiKeyScopes(['notes:write', 'invalid:scope', 'notes:write']), ['notes:write']);
  assert.deepEqual(normalizeApiKeyScopes([]), ['conversations:read']);

  assert.equal(hasRequiredScope(['conversations:read', 'notes:write'], 'notes:write'), true);
  assert.equal(hasRequiredScope(['conversations:read'], 'visitors:write'), false);
}

// 2. Carte externe dans la fiche visiteur
{
  const norm = normalizeExternalVisitorCard({
    enabled: true,
    title: '  CRM Back-Office ',
    url_template: 'https://crm.exemple.fr/card?email={{email}}&uid={{external_id}}',
    height: 900
  });
  assert.equal(norm.enabled, true);
  assert.equal(norm.title, 'CRM Back-Office');
  assert.equal(norm.height, 600, 'Hauteur bornée à 600px');

  const safeUrl = buildExternalCardUrl(norm.url_template, {
    email: 'jean+test@exemple.fr',
    externalId: 'usr 42'
  });
  assert.equal(safeUrl, 'https://crm.exemple.fr/card?email=jean%2Btest%40exemple.fr&uid=usr%2042');

  assert.equal(buildExternalCardUrl('http://crm.exemple.fr/card', {}), null, 'HTTP non chiffré refusé');
  assert.equal(buildExternalCardUrl('javascript:alert(1)', {}), null, 'Schéma JS refusé');
  assert.equal(buildExternalCardUrl('https://user:pass@crm.exemple.fr/card', {}), null, 'Identifiants URL refusés');
}

// 3. Extraction vidéos + images dans parseMarkdownMedia
{
  const md = [
    'Suivez ce tutoriel :',
    '![Écran accueil](https://cdn.exemple.fr/home.png)',
    '![video:Démo configuration](https://cdn.exemple.fr/setup.mp4)',
    '![Autre clip](https://cdn.exemple.fr/clip.webm?token=abc)'
  ].join('\n');

  const parsed = parseMarkdownMedia(md);
  assert.equal(parsed.text, 'Suivez ce tutoriel :');
  assert.deepEqual(parsed.images, [{ alt: 'Écran accueil', url: 'https://cdn.exemple.fr/home.png' }]);
  assert.deepEqual(parsed.videos, [
    { title: 'Démo configuration', url: 'https://cdn.exemple.fr/setup.mp4' },
    { title: 'Autre clip', url: 'https://cdn.exemple.fr/clip.webm?token=abc' }
  ]);
}

console.log('✓ Tous les tests Lot 6 passent avec succès');
