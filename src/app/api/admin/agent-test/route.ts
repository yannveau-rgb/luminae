import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { chatCompletion, CHAT_MODEL } from '@/lib/mistral';
import { retrieveContext } from '@/lib/rag';
import { buildBotMessages, NO_ANSWER, smallTalkKind } from '@/lib/ai-prompts';
import { wantsHumanAgent } from '@/lib/human-intent';
import { teamAvailability } from '@/lib/business-hours';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import type { BotSettings, Message } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * POST /api/admin/agent-test
 *
 * Banc de test de l'agent : rejoue le pipeline réel (intention humaine →
 * small talk → RAG hybride → Mistral) **sans rien persister**. Aucune
 * conversation, aucun message, aucun feedback n'est créé : tester ne doit pas
 * polluer les statistiques ni la boîte de réception.
 *
 * Deux configurations sont distinguées explicitement :
 *  - `saved` : celle qui répond réellement aux visiteurs ;
 *  - `draft` : les modifications non enregistrées envoyées par l'interface.
 */

interface TestBody {
  question?: unknown;
  draft?: unknown;
  history?: unknown;
}

function asString(value: unknown, max: number): string | undefined {
  return typeof value === 'string' ? value.trim().slice(0, max) : undefined;
}

function asNumber(value: unknown, min: number, max: number): number | undefined {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

/** Ne reprend du brouillon que les champs connus, typés et bornés. */
function applyDraft(base: BotSettings, raw: unknown): BotSettings {
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as Record<string, unknown>;
  const next: BotSettings = { ...base };

  const botName = asString(d.bot_name, 60);
  if (botName) next.bot_name = botName;
  for (const key of ['welcome_message', 'fallback_message', 'offline_message'] as const) {
    const v = asString(d[key], 500);
    if (v !== undefined) next[key] = v;
  }
  for (const key of ['company_name', 'company_activity', 'brand_vibe', 'custom_instructions', 'company_description'] as const) {
    const v = asString(d[key], 1500);
    if (v !== undefined) next[key] = v;
  }
  if (d.tone === 'formal' || d.tone === 'casual') next.tone = d.tone;
  if (d.reply_length === 'concise' || d.reply_length === 'normal' || d.reply_length === 'detailed') {
    next.reply_length = d.reply_length;
  }
  if (typeof d.small_talk_enabled === 'boolean') next.small_talk_enabled = d.small_talk_enabled;
  const threshold = asNumber(d.rag_threshold, 0, 1);
  if (threshold !== undefined) next.rag_threshold = threshold;
  const topK = asNumber(d.rag_top_k, 1, 10);
  if (topK !== undefined) next.rag_top_k = Math.round(topK);

  return next;
}

export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent('admin');

    // Deux appels IA par test (embedding + complétion) : quota borné.
    const limited = await enforce(AGENT_RULES.agentTest, req, `agent:${agent.id}`);
    if (limited) return limited;

    const body = (await req.json().catch(() => ({}))) as TestBody;
    const question = asString(body.question, 500);
    if (!question) {
      return NextResponse.json({ error: 'Posez une question (500 caractères maximum).' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: row, error } = await db.from('bot_settings').select('*').eq('id', 1).maybeSingle();
    if (error || !row) {
      return NextResponse.json(
        { error: 'Réglages de l’agent introuvables : le jeu de données initial n’a pas été exécuté.' },
        { status: 404 }
      );
    }

    const store = (row.suggestions && typeof row.suggestions === 'object' && !Array.isArray(row.suggestions)
      ? row.suggestions
      : {}) as Record<string, unknown>;
    const companyInfo = (store.company_info ?? {}) as Record<string, string>;

    const savedSettings: BotSettings = {
      ...(row as unknown as BotSettings),
      suggestions: Array.isArray(row.suggestions)
        ? (row.suggestions as unknown as string[])
        : ((store.initial_suggestions as string[]) ?? []),
      company_name: companyInfo.company_name ?? null,
      company_activity: companyInfo.company_activity ?? null,
      company_description: companyInfo.company_description ?? null,
      brand_vibe: companyInfo.brand_vibe ?? null,
      custom_instructions: companyInfo.custom_instructions ?? null
    };

    const used = body.draft ? 'draft' : 'saved';
    const settings = body.draft ? applyDraft(savedSettings, body.draft) : savedSettings;

    // Historique de test optionnel, borné aux 8 derniers échanges.
    const history: Pick<Message, 'sender' | 'content'>[] = Array.isArray(body.history)
      ? (body.history as Array<Record<string, unknown>>)
          .filter((m) => (m.sender === 'visitor' || m.sender === 'bot') && typeof m.content === 'string')
          .slice(-8)
          .map((m) => ({ sender: m.sender as 'visitor' | 'bot', content: String(m.content).slice(0, 500) }))
      : [];

    const startedAt = Date.now();
    const base = {
      used,
      settingsUpdatedAt: (row as { updated_at?: string }).updated_at ?? null,
      model: CHAT_MODEL,
      historyLength: history.length
    };

    if (!process.env.MISTRAL_API_KEY) {
      return NextResponse.json(
        {
          ...base,
          ok: false,
          error:
            'MISTRAL_API_KEY n’est pas configurée dans cet environnement : le moteur IA ne peut pas être testé ici.'
        },
        { status: 503 }
      );
    }

    // 1) Demande explicite d'un humain — même règle que le moteur.
    if (wantsHumanAgent(question)) {
      const availability = await teamAvailability().catch(() => null);
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'explicit',
        answer: null,
        visitorMessage: availability?.open
          ? settings.fallback_message
          : `${settings.offline_message} ${availability?.waitPhrase ?? ''}`.trim(),
        availability: availability
          ? { open: availability.open, availableAgents: availability.availableAgents.length }
          : null,
        sources: [],
        latencyMs: Date.now() - startedAt
      });
    }

    // 2) Small talk — réponse directe, sans RAG (identique au moteur).
    const talk = smallTalkKind(question);
    if (talk) {
      const reply =
        talk === 'greeting'
          ? settings.small_talk_enabled
            ? 'Bonjour ! Ravi de vous lire 😊 Posez-moi votre question, je fais de mon mieux pour vous aider immédiatement.'
            : 'Bonjour ! Comment puis-je vous aider ?'
          : 'Avec plaisir ! Si vous avez une autre question, je suis là.';
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'smalltalk',
        answer: reply,
        visitorMessage: reply,
        sources: [],
        latencyMs: Date.now() - startedAt
      });
    }

    // 3) RAG — mêmes paramètres que la production.
    let articles;
    try {
      articles = await retrieveContext(question, null, settings);
    } catch (err) {
      console.error('[agent-test] RAG indisponible', err);
      const availability = await teamAvailability().catch(() => null);
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'ai_down',
        answer: null,
        visitorMessage: settings.offline_message,
        availability: availability ? { open: availability.open, availableAgents: availability.availableAgents.length } : null,
        sources: [],
        error: err instanceof Error ? err.message : 'Recherche indisponible.',
        latencyMs: Date.now() - startedAt
      });
    }

    const sources = articles.map((a) => ({
      id: a.id,
      title: a.title,
      category: a.category,
      score: Number(a.score.toFixed(3)),
      similarity: Number(a.similarity.toFixed(3)),
      excerpt: a.content.slice(0, 180)
    }));

    if (articles.length === 0) {
      const availability = await teamAvailability().catch(() => null);
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'no_match',
        answer: null,
        visitorMessage: availability?.open
          ? settings.fallback_message
          : `${settings.offline_message} ${availability?.waitPhrase ?? ''}`.trim(),
        availability: availability
          ? { open: availability.open, availableAgents: availability.availableAgents.length }
          : null,
        sources,
        latencyMs: Date.now() - startedAt
      });
    }

    // 4) Génération — température et budget identiques au moteur.
    let answer = '';
    try {
      answer = await chatCompletion(
        buildBotMessages({ settings, articles, history, question, context: null }),
        { temperature: 0.35, maxTokens: 600 }
      );
    } catch (err) {
      console.error('[agent-test] complétion indisponible', err);
      return NextResponse.json(
        {
          ...base,
          ok: false,
          error: err instanceof Error ? `Le modèle n’a pas répondu : ${err.message}` : 'Le modèle n’a pas répondu.',
          sources,
          latencyMs: Date.now() - startedAt
        },
        { status: 502 }
      );
    }

    if (!answer || answer.includes(NO_ANSWER)) {
      const availability = await teamAvailability().catch(() => null);
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'no_match',
        answer: null,
        visitorMessage: availability?.open
          ? settings.fallback_message
          : `${settings.offline_message} ${availability?.waitPhrase ?? ''}`.trim(),
        availability: availability
          ? { open: availability.open, availableAgents: availability.availableAgents.length }
          : null,
        sources,
        latencyMs: Date.now() - startedAt
      });
    }

    return NextResponse.json({
      ...base,
      ok: true,
      decision: 'answered',
      answer,
      visitorMessage: answer,
      sources,
      latencyMs: Date.now() - startedAt
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/agent-test]', err);
    return NextResponse.json({ error: 'Le test n’a pas pu être exécuté.' }, { status: 500 });
  }
}
