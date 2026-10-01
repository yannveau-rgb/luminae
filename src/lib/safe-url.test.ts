import assert from 'node:assert/strict';
import { parseHttpUrl, safeHref, sanitizeTitle } from './safe-url.ts';

console.log('--- Test Validation URLs Sécurisées & Anti-XSS (safe-url) ---');

// 1. Rejet des schémas dangereux (XSS)
assert.equal(parseHttpUrl('javascript:alert(1)'), null, 'javascript: doit être rejeté');
assert.equal(parseHttpUrl('JaVaScRiPt:alert(document.cookie)'), null, 'JaVaScRiPt: en casse mixte doit être rejeté');
assert.equal(parseHttpUrl('javascript:/*--></title></style></textarea>*/<script>alert(1)</script>'), null, 'injection script doit être rejetée');
assert.equal(parseHttpUrl('data:text/html,<script>alert(1)</script>'), null, 'data:text/html doit être rejeté');
assert.equal(parseHttpUrl('data:image/svg+xml;base64,PHN2Zz4='), null, 'data:svg doit être rejeté');
assert.equal(parseHttpUrl('vbscript:msgbox(1)'), null, 'vbscript: doit être rejeté');
assert.equal(parseHttpUrl('file:///etc/passwd'), null, 'file: doit être rejeté');

// 2. Rejet des tentatives d'obfuscation avec caractères invisibles / tabulations
assert.equal(parseHttpUrl('java\tscript:alert(1)'), null, 'tabulation dans le schéma doit être rejetée');
assert.equal(parseHttpUrl('java\nscript:alert(1)'), null, 'retour chariot dans le schéma doit être rejeté');
assert.equal(parseHttpUrl('java\x00script:alert(1)'), null, 'octet nul dans le schéma doit être rejeté');

// 3. Rejet des identifiants et mots de passe dans l'URL
assert.equal(parseHttpUrl('https://admin:secret@example.com/'), null, 'user:pass@host doit être rejeté');

// 4. Limite de longueur
const longUrl = 'https://example.com/' + 'a'.repeat(2040);
assert.equal(parseHttpUrl(longUrl), null, 'URL dépassant 2048 caractères doit être rejetée');

// 5. safeHref pour les balises <a>
assert.equal(safeHref('javascript:alert(1)'), undefined, 'safeHref sur javascript: doit renvoyer undefined');
assert.equal(safeHref('https://example.com/page?id=123'), 'https://example.com/page?id=123', 'safeHref sur URL HTTPS valide');
assert.equal(safeHref('http://example.com/test'), 'http://example.com/test', 'safeHref sur URL HTTP valide');

// 6. sanitizeTitle
assert.equal(sanitizeTitle('<script>alert(1)</script>Bienvenue'), 'script alert(1) /script Bienvenue', 'Les chevrons doivent être nettoyés');
assert.equal(sanitizeTitle('Titre\nSur\r\nDeux Lignes'), 'Titre Sur Deux Lignes', 'Les retours à la ligne doivent être fusionnés');

console.log('✓ Tous les tests safe-url passent avec succès (17 assertions)');
