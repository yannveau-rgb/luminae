import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { chatCompletion, describeAiError } from '@/lib/mistral';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST /api/admin/ai-coach
 * Analyse les dernières conversations (escaladées, résolues par un humain ou mal notées)
 * et propose :
 *  1) Des articles prêts à publier en 1 clic dans la base de connaissances RAG (avec audience suggérée)
 *  2) Des recommandations concrètes de règles « SI… ALORS… » ou consignes pour améliorer le bot
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const admin = await requireAdmin();
    const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
    if (limited) return limited;

    const db = supabaseAdmin();
    const since = new Date(Date.now() - 30 * 86400 * 1000).toISOString();

    const [{ data: convs }, { data: existingArticles }] = await Promise.all([
      db
        .from('conversations')
        .select('id, status, escalated_at, created_at')
        .gte('created_at', since)
        .order('updated_at', { ascending: false })
        .limit(40),
      db.from('articles').select('title, category').limit(100)
    ]);

    const convList = convs ?? [];
    if (convList.length === 0) {
      return NextResponse.json({
        summary: 'Pas encore assez de conversations sur les 30 derniers jours pour proposer des améliorations.',
        analyzedCount: 0,
        escalatedCount: 0,
        suggestedArticles: [],
        botImprovements: []
      });
    }

    const prioritized = [
      ...convList.filter((c) => Boolean(c.escalated_at)),
      ...convList.filter((c) => !c.escalated_at)
    ].slice(0, 18);

    const convIds = prioritized.map((c) => c.id);
    const { data: msgs } = await db
      .from('messages')
      .select('conversation_id, sender, content, internal_note, created_at')
      .in('conversation_id', convIds)
      .is('deleted_at', null)
      .neq('internal_note', true)
      .order('created_at', { ascending: true })
      .limit(350);

    const byConv = new Map<string, string[]>();
    for (const m of msgs ?? []) {
      if (m.sender === 'system') continue;
      const arr = byConv.get(m.conversation_id) ?? [];
      if (arr.length < 10) {
        const who = m.sender === 'visitor' ? 'Client' : m.sender === 'agent' ? 'Conseiller' : 'Bot';
        arr.push(`${who}: ${(m.content ?? '').slice(0, 260)}`);
        byConv.set(m.conversation_id, arr);
      }
    }

    const transcripts = Array.from(byConv.values())
      .filter((lines) => lines.length >= 2)
      .slice(0, 15)
      .map((lines, idx) => `--- Conversation #${idx + 1} ---\n${lines.join('\n')}`)
      .join('\n\n');

    if (!transcripts) {
      return NextResponse.json({
        summary: 'Les conversations récentes ne contiennent pas assez d’échanges exploitables.',
        analyzedCount: prioritized.length,
        escalatedCount: convList.filter((c) => Boolean(c.escalated_at)).length,
        suggestedArticles: [],
        botImprovements: []
      });
    }

    const existingTitles = (existingArticles ?? []).map((a) => a.title).join(' ; ');

    const raw = await chatCompletion(
      [
        {
          role: 'system',
          content:
            'Tu es un Coach IA expert en amélioration continue de chatbot support client. ' +
            'Analyse les conversations réelles ci-dessous (questions des correspondants et réponses apportées par les conseillers). ' +
            'Identifie les sujets mal couverts par le bot et propose :\n' +
            '1) Entre 1 et 4 nouveaux articles de base de connaissances PRÊTS À PUBLIER (ne duplique pas les titres existants), rédigés en français clair, structuré et actionnable.\n' +
            '2) Entre 1 et 4 améliorations concrètes du bot (règles « SI… ALORS… », mots-clés de transfert, ou consignes métier).\n\n' +
            'Réponds STRICTEMENT en JSON valide sans markdown autour :\n' +
            '{\n' +
            '  "summary": "Synthèse en 2 phrases des points forts et lacunes repérées",\n' +
            '  "suggestedArticles": [\n' +
            '    {"title": "Titre clair", "category": "Catégorie", "audiences": ["all"], "reason": "Pourquoi cet article aidera le bot", "content": "Contenu complet prêt à publier (étapes 1, 2, 3)"}\n' +
            '  ],\n' +
            '  "botImprovements": [\n' +
            '    {"kind": "rule|instruction|routing", "title": "Titre court", "detail": "Action concrète à paramétrer dans Studio Lumi"}\n' +
            '  ]\n' +
            '}'
        },
        {
          role: 'user',
          content: `Articles déjà présents dans la base : ${existingTitles || 'Aucun'}\n\nConversations récentes à analyser :\n${transcripts}`
        }
      ],
      { temperature: 0.25, maxTokens: 1600 }
    );

    const clean = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
    const match = clean.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : clean) as {
      summary?: string;
      suggestedArticles?: Array<{
        title?: string;
        category?: string;
        audiences?: string[];
        reason?: string;
        content?: string;
      }>;
      botImprovements?: Array<{ kind?: string; title?: string; detail?: string }>;
    };

    return NextResponse.json({
      summary: parsed.summary || 'Analyse terminée.',
      analyzedCount: prioritized.length,
      escalatedCount: convList.filter((c) => Boolean(c.escalated_at)).length,
      suggestedArticles: (parsed.suggestedArticles ?? [])
        .filter((a) => a && typeof a.title === 'string' && typeof a.content === 'string')
        .slice(0, 5),
      botImprovements: (parsed.botImprovements ?? [])
        .filter((b) => b && typeof b.title === 'string' && typeof b.detail === 'string')
        .slice(0, 5)
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const described = describeAiError(err);
    return NextResponse.json({ error: described.message }, { status: described.status });
  }
}
