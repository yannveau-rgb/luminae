import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { chatCompletion, describeAiError } from '@/lib/mistral';
import { retrieveContext } from '@/lib/rag';
import { buildCopilotMessages } from '@/lib/ai-prompts';
import type { BotSettings, Conversation, Message, VisitorContext } from '@/lib/types';

export const maxDuration = 60;

/**
 * POST /api/agent/conversations/[id]/copilot
 * Génère une suggestion de réponse pour l'agent, ancrée sur la base de
 * connaissances (RAG sur la dernière question du visiteur) + l'historique récent.
 * N'insère rien : renvoie juste { suggestion } que l'agent utilise ou ignore.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const agent = await requireAgent();
    const limited = await enforce(AGENT_RULES.copilot, req, agent.id);
    if (limited) return limited;
    const db = supabaseAdmin();

    const [{ data: conv }, { data: settings }] = await Promise.all([
      db.from('conversations').select('*').eq('id', (await params).id).maybeSingle(),
      db.from('bot_settings').select('*').eq('id', 1).maybeSingle()
    ]);
    if (!conv) return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });

    const { data: msgsDesc } = await db
      .from('messages')
      .select('sender, content, internal_note, created_at')
      .eq('conversation_id', conv.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(30);
    const messages = ((msgsDesc ?? []).reverse()) as Pick<Message, 'sender' | 'content' | 'internal_note'>[];

    // Dernière question du visiteur → base de la recherche RAG.
    const lastVisitor = [...messages].reverse().find((m) => m.sender === 'visitor' && !m.internal_note);
    if (!lastVisitor) {
      return NextResponse.json({ error: 'Aucune question du visiteur à traiter.' }, { status: 400 });
    }

    const rawStore = ((settings?.suggestions as Record<string, unknown>) ?? {}) as Record<string, unknown>;
    const companyInfo = ((rawStore.company_info ?? rawStore.company ?? {}) as Record<string, string>);
    const botSettings: BotSettings = {
      ...(settings as BotSettings),
      company_name: companyInfo.company_name ?? (settings as Record<string, unknown>)?.company_name as string ?? null,
      company_activity: companyInfo.company_activity ?? (settings as Record<string, unknown>)?.company_activity as string ?? null,
      company_description: companyInfo.company_description ?? (settings as Record<string, unknown>)?.company_description as string ?? null,
      brand_vibe: companyInfo.brand_vibe ?? (settings as Record<string, unknown>)?.brand_vibe as string ?? null,
      custom_instructions: companyInfo.custom_instructions ?? (settings as Record<string, unknown>)?.custom_instructions as string ?? null
    };
    const context: VisitorContext = {
      url: conv.source_url ?? '',
      os: conv.os ?? '',
      browser: conv.browser ?? '',
      device_type: conv.device_type ?? ''
    };

    const articles = await retrieveContext(lastVisitor.content, context, botSettings).catch((err) => {
      console.error('[agent/copilot] RAG', err);
      return [];
    });

    const suggestion = await chatCompletion(
      buildCopilotMessages({ settings: botSettings, conversation: conv as Conversation, messages, articles }),
      { temperature: 0.4, maxTokens: 500 }
    );

    // Une réponse vide ne doit pas ouvrir un panneau vide sans explication.
    if (!suggestion?.trim()) {
      return NextResponse.json({ error: 'Le Copilot n’a proposé aucune réponse. Réessayez.' }, { status: 502 });
    }

    return NextResponse.json({
      suggestion: suggestion.trim(),
      sources: articles.map((a) => ({ id: a.id, title: a.title }))
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[agent/copilot]', err);
    const { status, message } = describeAiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
