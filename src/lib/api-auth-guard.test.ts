import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- Test de garde d’authentification des routes API (/admin et /agent) ---');

function findRouteFiles(dir: string): string[] {
  let routes: string[] = [];
  if (!fs.existsSync(dir)) return routes;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      routes = routes.concat(findRouteFiles(fullPath));
    } else if (entry.isFile() && entry.name === 'route.ts') {
      routes.push(fullPath);
    }
  }
  return routes;
}

const adminRoutes = findRouteFiles(path.join(process.cwd(), 'src/app/api/admin'));
const agentRoutes = findRouteFiles(path.join(process.cwd(), 'src/app/api/agent'));

const allProtectedRoutes = [...adminRoutes, ...agentRoutes];

assert.ok(allProtectedRoutes.length > 0, 'Au moins une route protégée doit être trouvée');

const violations: string[] = [];

for (const routePath of allProtectedRoutes) {
  const content = fs.readFileSync(routePath, 'utf8');
  const relPath = path.relative(process.cwd(), routePath).replace(/\\/g, '/');
  const isAdminRoute = relPath.startsWith('src/app/api/admin/');

  // 1. Toute route doit appeler requireAgent ou requireAdmin
  const hasRequireAgent = /\brequireAgent\s*\(/.test(content);
  const hasRequireAdmin = /\brequireAdmin\s*\(/.test(content);
  const hasRequireAgentAdmin = /\brequireAgent\s*\(\s*['"]admin['"]\s*\)/.test(content);

  if (!hasRequireAgent && !hasRequireAdmin) {
    violations.push(`${relPath} ne contient aucun appel à requireAgent() ou requireAdmin() !`);
  } else if (isAdminRoute && !hasRequireAdmin && !hasRequireAgentAdmin) {
    violations.push(`${relPath} est sous /api/admin/ mais n’exige pas le rôle admin (requireAdmin() ou requireAgent('admin')) !`);
  }

  // 2. Toute route exportant une méthode mutante (POST, PUT, PATCH, DELETE) doit vérifier origineEtrangere(req)
  const hasMutatingMethod = /\bexport\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\b/.test(content);
  if (hasMutatingMethod && !/\borigineEtrangere\s*\(/.test(content)) {
    violations.push(`${relPath} exporte une méthode mutante (POST/PUT/PATCH/DELETE) sans vérifier origineEtrangere(req) !`);
  }
}

if (violations.length > 0) {
  console.error('Violations de sécurité détectées :');
  violations.forEach((v) => console.error('  - ' + v));
  assert.fail(`${violations.length} route(s) sous /api/admin ou /api/agent ne sont pas protégées par requireAgent/requireAdmin`);
}

console.log(`✓ Les ${allProtectedRoutes.length} routes sous /api/admin et /api/agent appellent bien requireAgent() ou requireAdmin().`);
