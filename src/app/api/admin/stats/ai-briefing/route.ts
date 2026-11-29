import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { chatCompletion } from '@/lib/mistral';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { fetchAll } from '@/lib/supabase/fetch-all';
import { classifyConversationIntent } from '@/lib/intent-classifier';
import { summarizeBotVotes, summarizeCsat } from '@/lib/support-metrics';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const WINDOW_DAYS = 30;

/**
 * En dessous de ce volume, une « synthèse stratégique » ne peut que broder :
 * on ne sollicite pas Mistral et l'interface l'explique.
 */
const MIN_CONVERSATIONS = 5;

/**
 * GET /api/admin/stats/ai-briefing
 * Synthèse rédigée par Mistral à partir des SEULS indicateurs calculés ici.
 *
 * Règle : aucune valeur de secours. L'ancienne version renvoyait, en cas
 * d'échec de Mistral, un briefing écrit à l'avance (« 92 % », « 98 % »,
 * « satisfaction élevée ») présenté comme une analyse réelle, et prenait 96 %
 * de satisfaction par défaut sans aucun vote. Désormais :
 *  - volume insuffisant → `briefing: null` + `reason: 'insufficient_data'` ;
 *  - échec de l'IA → 503 avec un message d'erreur, sans contenu inventé.
 */
export async function GET(req: Request) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch (err: unknown) {
    const error = err as { status?: number; message?: string };
    return NextResponse.json({ error: error.message ?? 'Accès refusé' }, { status: error.status ?? 403 });
  }
  const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
  if (limited) return limited;

  const db = supabaseAdmin();
  const from = new Date(Date.now() - WINDOW_DAYS * 86400000).toISOString();

  // Comptes exacts côté base, lectures paginées : pas de plafond silencieux.
  let feedbackValues: string[];
  let firstMsgs: { conversation_id: string; content: string | null; created_at: string }[];
  const [totalRes, escalatedRes] = await Promise.all([
    db.from('conversations').select('id', { count: 'exact', head: true }).gte('created_at', from),
    db
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', from)
      .not('escalated_at', 'is', null)
  ]);
  try {
    const [fb, msgs] = await Promise.all([
      fetchAll<{ id: string; value: string }>((a, b) =>
        db.from('message_feedback').select('id, value').gte('created_at', from).order('id').range(a, b)
      ),
      fetchAll<{ id: string; conversation_id: string; content: string | null; created_at: string }>((a, b) =>
        db
          .from('messages')
          .select('id, conversation_id, content, created_at')
          .eq('sender', 'visitor')
          .is('deleted_at', null)
          .gte('created_at', from)
          .order('id')
          .range(a, b)
      )
    ]);
    feedbackValues = fb.map((f) => f.value);
    firstMsgs = msgs.sort((x, y) => x.created_at.localeCompare(y.created_at));
  } catch (err) {
    console.error('[ai-briefing] lecture', err);
    return NextResponse.json({ error: 'Lecture des indicateurs impossible.' }, { status: 500 });
  }

  const firstError = totalRes.error ?? escalatedRes.error;
  if (firstError) {
    console.error('[ai-briefing] lecture', firstError);
    return NextResponse.json({ error: 'Lecture des indicateurs impossible.' }, { status: 500 });
  }

  const total = totalRes.count ?? 0;
  const escalated = escalatedRes.count ?? 0;
  const csat = summarizeCsat(feedbackValues);
  const votes = summarizeBotVotes(feedbackValues);

  if (total < MIN_CONVERSATIONS) {
    return NextResponse.json({
      briefing: null,
      reason: 'insufficient_data',
      total,
      minimum: MIN_CONVERSATIONS,
      generatedAt: new Date().toISOString()
    });
  }

  // Motifs réels : intention du premier message de chaque conversation.
  const seen = new Set<string>();
  const motives = new Map<string, number>();
  for (const m of firstMsgs) {
    if (seen.has(m.conversation_id)) continue;
    seen.add(m.conversation_id);
    const label = classifyConversationIntent(m.content).label;
    motives.set(label, (motives.get(label) ?? 0) + 1);
  }
  const topMotives = [...motives.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

  const escalationRate = Math.round((escalated / total) * 100);
  const facts = [
    `Conversations ouvertes : ${total}`,
    `Escaladées vers un conseiller : ${escalated} (${escalationRate} %)`,
    csat.count > 0
      ? `Satisfaction (CSAT) : ${csat.average}/5 sur ${csat.count} notes, ${csat.satisfiedRate} % de notes 4 ou 5`
      : 'Satisfaction (CSAT) : aucune note reçue',
    votes.up + votes.down > 0
      ? `Votes sur les réponses du bot : ${votes.up} positifs, ${votes.down} négatifs`
      : 'Votes sur les réponses du bot : aucun',
    topMotives.length > 0
      ? `Motifs de contact (classement par mots-clés du premier message) : ${topMotives
          .map(([l, n]) => `${l} (${n})`)
          .join(', ')}`
      : 'Motifs de contact : non disponibles'
  ];

  const systemPrompt = `Tu rédiges une synthèse pour l'équipe support de Luminae.
Tu ne disposes QUE des faits ci-dessous, mesurés sur les ${WINDOW_DAYS} derniers jours.

FAITS :
${facts.map((f) => `- ${f}`).join('\n')}

RÈGLES ABSOLUES :
- N'invente aucun chiffre, délai, pourcentage ou tendance absent des faits.
- N'affirme rien sur la vitesse de réponse, le chiffre d'affaires ou l'évolution dans le temps : ces données ne te sont pas fournies.
- Si une donnée manque, dis-le simplement.
- Français sobre, sans superlatifs.

Réponds en JSON strict, sans backticks :
{
  "headline": "une phrase factuelle",
  "highlights": ["2 ou 3 constats tirés des faits"],
  "recommendedActions": ["2 ou 3 actions concrètes justifiées par les faits"],
  "executiveNarrative": "un paragraphe court"
}`;

  try {
    const raw = await chatCompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: 'Rédige la synthèse en t’en tenant strictement aux faits fournis.' }
      ],
      { temperature: 0.2, maxTokens: 900 }
    );
    const parsed = JSON.parse(raw.replace(/```json/gi, '').replace(/```/g, '').trim());
    const asList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

    return NextResponse.json({
      briefing: {
        period: `${WINDOW_DAYS} derniers jours`,
        headline: typeof parsed.headline === 'string' ? parsed.headline : '',
        highlights: asList(parsed.highlights),
        // Les motifs affichés viennent de nos données, pas du texte de l'IA.
        topMotives: topMotives.map(([l, n]) => `${l} (${n})`),
        recommendedActions: asList(parsed.recommendedActions),
        executiveNarrative: typeof parsed.executiveNarrative === 'string' ? parsed.executiveNarrative : ''
      },
      generatedAt: new Date().toISOString()
    });
  } catch (err: unknown) {
    console.error('[ai-briefing] Mistral', err);
    const message = err instanceof Error && /429|rate.?limit/i.test(err.message)
      ? 'Limite de requêtes Mistral atteinte. Réessayez dans quelques minutes.'
      : 'La synthèse IA n’a pas pu être générée.';
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
