import { NextResponse } from 'next/server';
import { assertBrandAccess, AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { chatCompletion, chatCompletionStream, describeAiError } from '@/lib/mistral';
import { retrieveContext } from '@/lib/rag';
import { buildCopilotMessages, type CopilotMode } from '@/lib/ai-prompts';
import { getBotWithBrand, getDefaultBot } from '@/lib/multi-brand';
import { normalizeProfileKey, resolveProfilesMap } from '@/lib/profiles';
import type { Conversation, Message, VisitorContext } from '@/lib/types';

export const maxDuration = 60;

const ALLOWED_MODES = new Set<CopilotMode>(['draft', 'rephrase', 'shorten', 'empathetic', 'handoff_note']);

function summarizeDiagnostic(diag: unknown): string | null {
  if (!diag || typeof diag !== 'object') return null;
  const d = diag as Record<string, any>;
  const parts: string[] = [];
  if (d.url) parts.push(`URL: ${String(d.url).slice(0, 140)}`);
  if (d.viewport) parts.push(`Viewport: ${d.viewport}`);
  if (Array.isArray(d.console_errors) && d.console_errors.length > 0) {
    parts.push(`Erreurs JS (${d.console_errors.length}): ${d.console_errors.slice(-3).map((e: any) => String(e?.message ?? e)).join(' ; ').slice(0, 280)}`);
  }
  if (Array.isArray(d.network_errors) && d.network_errors.length > 0) {
    parts.push(`Erreurs HTTP (${d.network_errors.length}): ${d.network_errors.slice(-3).map((e: any) => `${e?.status ?? ''} ${e?.url ?? e}`).join(' ; ').slice(0, 280)}`);
  }
  return parts.length > 0 ? parts.join(' | ') : null;
}

/**
 * POST /api/agent/conversations/[id]/copilot
 * Copilot v2 cloisonné par bot/marque : RAG scopé `conv.bot_id`, contexte complet et streaming SSE.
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

    const body = (await req.json().catch(() => ({}))) as {
      mode?: string;
      draftText?: string;
      targetLanguage?: string | null;
      stream?: boolean;
    };
    const mode: CopilotMode = ALLOWED_MODES.has(body.mode as CopilotMode) ? (body.mode as CopilotMode) : 'draft';
    const wantStream = body.stream === true;

    const [{ data: conv }, { data: cannedList }] = await Promise.all([
      db.from('conversations').select('*').eq('id', (await params).id).maybeSingle(),
      db.from('canned_responses').select('shortcode, title').limit(12)
    ]);
    if (!conv) return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });

    await assertBrandAccess(agent, conv.brand_id);

    const botBundle = (await getBotWithBrand(conv.bot_id)) ?? (await getDefaultBot());
    if (!botBundle) return NextResponse.json({ error: 'Assistant introuvable.' }, { status: 404 });

    const [{ data: msgsDesc }, { data: visitorRow }] = await Promise.all([
      db
        .from('messages')
        .select('sender, content, internal_note, created_at')
        .eq('conversation_id', conv.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(35),
      db.from('visitors').select('notes').eq('id', conv.visitor_id).maybeSingle()
    ]);
    const messages = ((msgsDesc ?? []).reverse()) as Pick<Message, 'sender' | 'content' | 'internal_note'>[];

    const recentVisitorMsgs = messages.filter((m) => m.sender === 'visitor' && !m.internal_note).slice(-4);
    if (recentVisitorMsgs.length === 0 && mode === 'draft') {
      return NextResponse.json({ error: 'Aucune question du visiteur à traiter.' }, { status: 400 });
    }
    const ragQuery = recentVisitorMsgs.map((m) => m.content).join('\n').slice(-600) || body.draftText || '';

    const botSettings = botBundle.normalizedSettings;
    const context: VisitorContext = {
      url: conv.source_url ?? '',
      os: conv.os ?? '',
      browser: conv.browser ?? '',
      device_type: conv.device_type ?? ''
    };

    const profilesMap = resolveProfilesMap({ profiles: botBundle.bot.profiles_config });
    const profileKey = normalizeProfileKey((conv as { visitor_profile?: string | null }).visitor_profile);
    const allowedAudiences = profilesMap[profileKey]?.allowedAudiences ?? ['all', profileKey];

    const articles = ragQuery.trim()
      ? await retrieveContext(ragQuery, context, botSettings, {
          botId: botBundle.bot.id,
          allowedAudiences
        }).catch((err) => {
          console.error('[agent/copilot] RAG', err);
          return [];
        })
      : [];

    const promptMessages = buildCopilotMessages({
      settings: botSettings,
      conversation: conv as Conversation,
      messages,
      articles,
      mode,
      draftText: typeof body.draftText === 'string' ? body.draftText : undefined,
      targetLanguage: typeof body.targetLanguage === 'string' ? body.targetLanguage : null,
      visitorNotes: (visitorRow as any)?.notes ?? null,
      diagnosticSummary: summarizeDiagnostic((conv as any).diagnostic),
      cannedHints: (cannedList ?? []).map((c) => ({ shortcut: c.shortcode, title: c.title }))
    });

    const sources = articles.map((a) => ({ id: a.id, title: a.title }));

    if (wantStream) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const sendEvent = (obj: Record<string, unknown>) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
          };
          try {
            sendEvent({ type: 'sources', sources });
            let accumulated = '';
            const full = await chatCompletionStream(promptMessages, {
              temperature: mode === 'handoff_note' ? 0.2 : 0.4,
              maxTokens: 550,
              botId: botBundle.bot.id,
              onProgress: (_partial, delta) => {
                if (delta) {
                  accumulated += delta;
                  sendEvent({ type: 'delta', text: delta });
                }
              }
            });
            if (!accumulated && full) {
              sendEvent({ type: 'delta', text: full });
            }
            sendEvent({ type: 'done' });
          } catch (err) {
            const { message } = describeAiError(err);
            sendEvent({ type: 'error', error: message });
          } finally {
            controller.close();
          }
        }
      });

      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive'
        }
      });
    }

    const suggestion = await chatCompletion(promptMessages, {
      temperature: mode === 'handoff_note' ? 0.2 : 0.4,
      maxTokens: 550,
      botId: botBundle.bot.id
    });

    if (!suggestion?.trim()) {
      return NextResponse.json({ error: 'Le Copilot n’a proposé aucune réponse. Réessayez.' }, { status: 502 });
    }

    return NextResponse.json({
      suggestion: suggestion.trim(),
      sources
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[agent/copilot]', err);
    const { status, message } = describeAiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
