import assert from 'node:assert/strict';
import { parseMarkdownMedia } from './markdown-media.ts';

console.log('--- Test Extraction Médias & Liens Markdown (markdown-media) ---');

// 1. Image Markdown : doit être extraite sans laisser "!" ni être capturée comme lien
const imgRes = parseMarkdownMedia('Voici la capture :\n![Capture écran](https://cdn.example.com/screen.png)');
assert.deepEqual(imgRes.images, [{ alt: 'Capture écran', url: 'https://cdn.example.com/screen.png' }]);
assert.deepEqual(imgRes.links, []);
assert.equal(imgRes.text, 'Voici la capture :');

// 2. Rejet des schémas dangereux (javascript:, data:, user:pass@host)
const xssImg = parseMarkdownMedia('![XSS](javascript:alert(1)) et ![Data](data:image/png;base64,AAA)');
assert.deepEqual(xssImg.images, []);
assert.equal(xssImg.text, '![XSS](javascript:alert(1)) et ![Data](data:image/png;base64,AAA)');

const credUrl = parseMarkdownMedia('![Cred](https://user:pass@example.com/a.png)');
assert.deepEqual(credUrl.images, []);

// 3. Combinaison texte + image + lien HTTPS + lien tel: + choix workflow
const combo = parseMarkdownMedia(
  [
    'Bonjour Marie,',
    '![Guide visuel](https://cdn.example.com/guide.webp)',
    'Consultez le [Guide complet](https://aide.example.com/doc) ou appelez le [Support](tel:+33 1 23 45 67 89).',
    '',
    '• Option A',
    '• Option B'
  ].join('\n')
);

assert.deepEqual(combo.images, [{ alt: 'Guide visuel', url: 'https://cdn.example.com/guide.webp' }]);
assert.deepEqual(combo.links, [
  { label: 'Guide complet', url: 'https://aide.example.com/doc' },
  { label: 'Support', url: 'tel:+33123456789' }
]);
assert.equal(
  combo.text,
  'Bonjour Marie,\n\nConsultez le Guide complet ou appelez le Support.\n\n• Option A\n• Option B'
);

console.log('✓ Tous les tests markdown-media passent avec succès');
