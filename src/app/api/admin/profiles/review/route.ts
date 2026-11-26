import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { chatCompletion } from '@/lib/mistral';
import { enforce, AGENT_RULES } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  lintProfileConfig,
  normalizeRuleConditions,
  PROFILE_META,
  type ProfileConfig,
  type ProfileLintIssue
} from '@/lib/profiles';

export const maxDuration = 30;

/**
 * POST /api/admin/profiles/review
 * Analyse la configuration d'un profil (mode de routage, consignes, règles « Quand… Alors… »
 * et couverture documentaire) en combinant vérifications statiques + conseils IA Mistral.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const admin = await requireAdmin();
    const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
    if (limited) return limited;

    const body = await req.json().catch(() => ({}));
    const profile = body?.profile as ProfileConfig | undefined;
    if (!profile || !profile.key) {
      return NextResponse.json({ error: 'Configuration de profil manquante.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    // Compte les articles accessibles pour les audiences de ce profil (dégradation gracieuse avant migration 0020)
    let matchingArticlesCount = 0;
    const withAud = await db.from('articles').select('id, audiences').limit(500);
    if (!withAud.error && Array.isArray(withAud.data)) {
      const allowed = new Set(profile.allowedAudiences ?? ['all']);
      matchingArticlesCount = withAud.data.filter((a: any) => {
        const auds = Array.isArray(a.audiences) && a.audiences.length > 0 ? a.audiences : ['all'];
        return auds.some((x: string) => allowed.has(x));
      }).length;
    } else {
      const fallback = await db.from('articles').select('id', { count: 'exact', head: true });
      matchingArticlesCount = fallback.count ?? 0;
    }

    const staticIssues = lintProfileConfig(profile, matchingArticlesCount);

    // Analyse IA approfondie par Mistral (conflits subtils, clarté des consignes, trous de couverture)
    let aiAdvice: ProfileLintIssue[] = [];
    let summary =
      staticIssues.length === 0
        ? 'Configuration cohérente et prête à être testée dans le simulateur.'
        : 'Quelques points d’attention ont été repérés sur ce profil.';

    try {
      const meta = PROFILE_META[profile.key];
      const raw = await chatCompletion(
        [
          {
            role: 'system',
            content:
              'Tu es un expert en conception d’assistants IA support pour plateforme d’examens en ligne. ' +
              'Analyse la configuration de profil ci-dessous et repère uniquement les vrais problèmes pratiques ' +
              '(règles mal formulées, mots-clés ambigus, consignes contradictoires, risques de faux transferts, manque de clarté). ' +
              'Réponds STRICTEMENT en JSON valide de la forme : ' +
              '{"summary":"1 phrase de synthèse","tips":[{"severity":"warning|info|error","title":"Titre court","advice":"Conseil concret et actionnable en français"}]} (max 3 conseils).'
          },
          {
            role: 'user',
            content: JSON.stringify({
              profil: meta.label,
              routage: profile.routing,
              ton: profile.tone,
              articles_accessibles: matchingArticlesCount,
              audiences_autorisees: profile.allowedAudiences,
              consignes: profile.customInstructions,
              regles: profile.rules.map((r) => ({
                nom: r.name,
                active: r.enabled,
                mode: r.matchMode ?? 'all',
                conditions: normalizeRuleConditions(r),
                action: r.actionType,
                reponse: r.replyMessage
              }))
            })
          }
        ],
        { temperature: 0.2, maxTokens: 450 }
      );

      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { summary?: string; tips?: ProfileLintIssue[] };
        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          summary = parsed.summary.trim();
        }
        if (Array.isArray(parsed.tips)) {
          aiAdvice = parsed.tips
            .filter((t) => t && typeof t.title === 'string' && typeof t.advice === 'string')
            .slice(0, 3)
            .map((t) => ({
              severity: t.severity === 'error' || t.severity === 'warning' ? t.severity : 'info',
              title: t.title.slice(0, 90),
              advice: t.advice.slice(0, 260)
            }));
        }
      }
    } catch (err) {
      console.warn('[profiles/review] Mistral indisponible, repli lint statique :', err);
    }

    return NextResponse.json({
      summary,
      matchingArticlesCount,
      issues: [...staticIssues, ...aiAdvice]
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[admin/profiles/review]', err);
    return NextResponse.json({ error: 'Impossible d’analyser ce profil.' }, { status: 500 });
  }
}
