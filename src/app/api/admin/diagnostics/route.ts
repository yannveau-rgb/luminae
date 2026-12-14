import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { chatCompletion } from '@/lib/mistral';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let cachedAiCheck: { expiresAt: number; check: DiagnosticCheck } | null = null;

export interface DiagnosticCheck {
  id: string;
  name: string;
  category: 'database' | 'ai' | 'storage' | 'realtime' | 'security';
  status: 'healthy' | 'degraded' | 'down' | 'warning';
  latencyMs: number;
  message: string;
  details?: Record<string, unknown>;
}

export interface SystemHealthReport {
  timestamp: string;
  overallStatus: 'healthy' | 'degraded' | 'down';
  checks: DiagnosticCheck[];
}

/**
 * GET /api/admin/diagnostics
 * Sonde réelle des sous-systèmes critiques :
 * 1. Base de données Supabase (lecture bot_settings & latence)
 * 2. API Mistral AI (modèle et disponibilité)
 * 3. Supabase Storage (bucket attachments)
 * 4. RLS & Sécurité
 */
export async function GET() {
  try {
    await requireAgent('admin');
  } catch (err: unknown) {
    const error = err as { status?: number; message?: string };
    return NextResponse.json({ error: error.message ?? 'Accès refusé' }, { status: error.status ?? 403 });
  }

  const checks: DiagnosticCheck[] = [];
  const db = supabaseAdmin();

  // 1. Diagnostic Base de données Supabase
  const dbStart = Date.now();
  try {
    const { data, error } = await db.from('bot_settings').select('id, updated_at').eq('id', 1).maybeSingle();
    const dbLatency = Date.now() - dbStart;
    if (error || !data) {
      checks.push({
        id: 'supabase_db',
        name: 'Base de données Supabase',
        category: 'database',
        status: 'down',
        latencyMs: dbLatency,
        message: error ? `Erreur SQL: ${error.message}` : 'Ligne bot_settings introuvable (seed manquant).'
      });
    } else {
      checks.push({
        id: 'supabase_db',
        name: 'Base de données Supabase (PostgreSQL)',
        category: 'database',
        status: dbLatency > 1500 ? 'degraded' : 'healthy',
        latencyMs: dbLatency,
        message: dbLatency > 1500 ? 'Opérationnelle mais latence élevée' : 'Opérationnelle et réactive'
      });
    }
  } catch (err: any) {
    checks.push({
      id: 'supabase_db',
      name: 'Base de données Supabase',
      category: 'database',
      status: 'down',
      latencyMs: Date.now() - dbStart,
      message: err.message || 'Connexion à la base impossible'
    });
  }

  // 2. Diagnostic Mistral AI (Souveraineté & RAG)
  const aiStart = Date.now();
  if (!process.env.MISTRAL_API_KEY) {
    checks.push({
      id: 'mistral_ai',
      name: 'Mistral AI (Inférence & Embeddings)',
      category: 'ai',
      status: 'down',
      latencyMs: 0,
      message: 'MISTRAL_API_KEY non configurée dans l’environnement.'
    });
  } else if (cachedAiCheck && cachedAiCheck.expiresAt > Date.now()) {
    checks.push(cachedAiCheck.check);
  } else {
    try {
      // Test d'un ping minimal ultra-léger (mis en cache 5 minutes pour préserver les quotas IA)
      const testReply = await chatCompletion(
        [{ role: 'user', content: 'ping' }],
        { maxTokens: 5, temperature: 0.1 }
      );
      const aiLatency = Date.now() - aiStart;
      const aiCheck: DiagnosticCheck = {
        id: 'mistral_ai',
        name: 'Mistral AI (Modèles souverains UE)',
        category: 'ai',
        status: aiLatency > 3500 ? 'degraded' : 'healthy',
        latencyMs: aiLatency,
        message: 'Modèles disponibles et prêts pour l’inférence',
        details: { responseSample: testReply?.slice(0, 30) }
      };
      cachedAiCheck = { expiresAt: Date.now() + 5 * 60 * 1000, check: aiCheck };
      checks.push(aiCheck);
    } catch (err: any) {
      checks.push({
        id: 'mistral_ai',
        name: 'Mistral AI (Inférence)',
        category: 'ai',
        status: 'degraded',
        latencyMs: Date.now() - aiStart,
        message: `API Mistral inaccessible: ${err.message || 'Erreur inconnue'}. Les conversations humaines continuent de fonctionner.`
      });
    }
  }

  // 3. Diagnostic Supabase Storage (Pièces jointes)
  const storageStart = Date.now();
  try {
    const { data: buckets, error: bErr } = await db.storage.listBuckets();
    const storageLatency = Date.now() - storageStart;
    const hasAttachments = buckets?.some((b) => b.name === 'attachments');
    if (bErr) {
      checks.push({
        id: 'supabase_storage',
        name: 'Stockage de fichiers (Storage)',
        category: 'storage',
        status: 'degraded',
        latencyMs: storageLatency,
        message: `Erreur d'accès aux compartiments : ${bErr.message}`
      });
    } else if (!hasAttachments) {
      checks.push({
        id: 'supabase_storage',
        name: 'Stockage de fichiers (Storage)',
        category: 'storage',
        status: 'warning',
        latencyMs: storageLatency,
        message: 'Bucket « attachments » non détecté (migration 0003 requise pour les pièces jointes).'
      });
    } else {
      checks.push({
        id: 'supabase_storage',
        name: 'Stockage de fichiers (Bucket « attachments »)',
        category: 'storage',
        status: 'healthy',
        latencyMs: storageLatency,
        message: 'Opérationnel pour les pièces jointes et avatars'
      });
    }
  } catch (err: any) {
    checks.push({
      id: 'supabase_storage',
      name: 'Stockage de fichiers',
      category: 'storage',
      status: 'down',
      latencyMs: Date.now() - storageStart,
      message: err.message || 'Échec de connexion au service Storage'
    });
  }

  // 4. Diagnostic Domaines autorisés & Sécurité Widget (CSP fail-closed dans src/proxy.ts)
  const { data: activeSites } = await db.from('brand_sites').select('name, allowed_origins').eq('is_active', true);
  const envRaw = (process.env.WIDGET_ALLOWED_ORIGINS ?? '').trim();
  const envOrigins = envRaw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const envHasWildcard = envOrigins.some((o) => o === '*');
  const sitesList = activeSites ?? [];
  const sitesWithWildcard = sitesList.filter(
    (s) => Array.isArray(s.allowed_origins) && s.allowed_origins.some((o: string) => o.trim() === '*')
  );
  const sitesWithOriginsCount = sitesList.filter(
    (s) => Array.isArray(s.allowed_origins) && s.allowed_origins.some((o: string) => o.trim() && o.trim() !== '*')
  ).length;

  let originsStatus: DiagnosticCheck['status'];
  let originsMessage: string;
  if (sitesWithWildcard.length > 0) {
    originsStatus = 'warning';
    originsMessage = `Site(s) avec origine « * » : ${sitesWithWildcard.map((s) => s.name).join(', ')} (remplacer par des domaines explicites).`;
  } else if (envHasWildcard) {
    originsStatus = 'warning';
    originsMessage =
      "WIDGET_ALLOWED_ORIGINS contient « * » (ignoré par la CSP fail-closed : seul 'self' est autorisé sans clé site).";
  } else if (sitesWithOriginsCount > 0 || envOrigins.length > 0) {
    originsStatus = 'healthy';
    const envNote = envOrigins.length > 0 ? ` ; env : ${envOrigins.join(', ')}` : '';
    originsMessage = `CSP fail-closed active — ${sitesWithOriginsCount} site(s) configuré(s)${envNote}.`;
  } else {
    originsStatus = 'warning';
    originsMessage = "Aucune origine externe configurée : le widget est restreint à son propre domaine ('self').";
  }

  checks.push({
    id: 'security_origins',
    name: 'Sécurité d’intégration & Origines (Iframe)',
    category: 'security',
    status: originsStatus,
    latencyMs: 1,
    message: originsMessage
  });

  // 5. Diagnostic qualité d'identification visiteur (`window.Luminae.identify()`) sur les 7 derniers jours
  try {
    const sinceIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: recentVisitors, error: vErr } = await db
      .from('visitors')
      .select('identify_status')
      .gte('last_seen_at', sinceIso)
      .limit(500);

    if (vErr) {
      checks.push({
        id: 'visitor_identify',
        name: 'Identification visiteurs (identify)',
        category: 'security',
        status: 'warning',
        latencyMs: 1,
        message: 'Colonnes de diagnostic identify() absentes (migration 0031 requise).'
      });
    } else {
      const rows = recentVisitors ?? [];
      const total = rows.length;
      const incomplete = rows.filter((r) => r.identify_status === 'incomplete').length;
      const missing = rows.filter((r) => r.identify_status === 'missing').length;
      let status: DiagnosticCheck['status'] = 'healthy';
      let message =
        total === 0
          ? 'Aucun visiteur récent sur les 7 derniers jours.'
          : `${total - incomplete - missing}/${total} visiteurs correctement identifiés sur les 7 derniers jours.`;

      if (incomplete > 0) {
        status = 'warning';
        message = `${incomplete} visiteur(s) avec identification incomplète (valeurs « undefined » ou champs vides) sur les 7 derniers jours.`;
      } else if (total >= 5 && missing / total >= 0.5) {
        status = 'warning';
        message = `${missing}/${total} visiteurs sans appel identify() sur les 7 derniers jours : vérifiez l’intégration widget sur vos pages connectées.`;
      }

      checks.push({
        id: 'visitor_identify',
        name: 'Identification visiteurs (identify)',
        category: 'security',
        status,
        latencyMs: 1,
        message,
        details: { total, incomplete, missing }
      });
    }
  } catch {
    // Non bloquant
  }

  // Évaluation de l'état global
  const isDown = checks.some((c) => c.status === 'down');
  const isDegraded = checks.some((c) => c.status === 'degraded' || c.status === 'warning');
  const overallStatus = isDown ? 'down' : isDegraded ? 'degraded' : 'healthy';

  const report: SystemHealthReport = {
    timestamp: new Date().toISOString(),
    overallStatus,
    checks
  };

  return NextResponse.json(report);
}
