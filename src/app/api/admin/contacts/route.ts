import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { normalizeProfileKey } from '@/lib/profiles';
import { loadBotsCatalogMap } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/contacts?q=...&profile=...&brandId=...&botId=...
 * Annuaire CRM complet des contacts enrichi de leur marque et assistant d'origine.
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get('q') ?? '').trim().toLowerCase();
    const profileFilter = (searchParams.get('profile') ?? 'all').trim().toLowerCase();
    const rawBrandId = searchParams.get('brandId');
    const rawBotId = searchParams.get('botId');
    const filterBotId = rawBotId && isUuid(rawBotId) ? rawBotId : null;
    const filterBrandId = !filterBotId && rawBrandId && isUuid(rawBrandId) ? rawBrandId : null;

    const db = supabaseAdmin();
    let vQuery = db
      .from('visitors')
      .select('id, brand_id, bot_id, display_name, email, profile, notes, custom_data, last_seen_at, created_at')
      .order('last_seen_at', { ascending: false, nullsFirst: false })
      .limit(300);
    if (filterBotId) vQuery = vQuery.eq('bot_id', filterBotId);
    else if (filterBrandId) vQuery = vQuery.eq('brand_id', filterBrandId);

    const [{ data: visitorsRows, error: vErr }, catalogMap, { data: brandsRows }] = await Promise.all([
      vQuery,
      loadBotsCatalogMap(),
      db.from('brands').select('id, name, primary_color').neq('status', 'archived').order('created_at')
    ]);
    if (vErr) throw new Error(vErr.message);

    const visitors: any[] = visitorsRows ?? [];
    const brandMap = new Map((brandsRows ?? []).map((b) => [b.id, b]));
    if (visitors.length === 0) {
      return NextResponse.json({
        contacts: [],
        brands: brandsRows ?? [],
        bots: Array.from(catalogMap.values())
      });
    }

    const visitorIds = visitors.map((v) => v.id);
    const { data: convs } = await db
      .from('conversations')
      .select('id, brand_id, bot_id, visitor_id, status, priority, ticket_number, source_url, created_at, updated_at')
      .in('visitor_id', visitorIds)
      .order('updated_at', { ascending: false })
      .limit(1000);

    const convsByVisitor = new Map<string, any[]>();
    for (const c of convs ?? []) {
      const list = convsByVisitor.get(c.visitor_id) ?? [];
      list.push(c);
      convsByVisitor.set(c.visitor_id, list);
    }

    let contacts = visitors.map((v) => {
      const vConvs = convsByVisitor.get(v.id) ?? [];
      const profile = normalizeProfileKey(v.profile);
      const botMeta = v.bot_id ? catalogMap.get(v.bot_id) : undefined;
      const brandMeta = v.brand_id ? brandMap.get(v.brand_id) : undefined;
      return {
        id: v.id,
        brand_id: v.brand_id ?? null,
        brand_name: botMeta?.brand_name ?? brandMeta?.name ?? null,
        brand_color: botMeta?.brand_color ?? brandMeta?.primary_color ?? null,
        bot_id: v.bot_id ?? null,
        bot_name: botMeta ? botMeta.display_name || botMeta.name : null,
        display_name: v.display_name || null,
        email: v.email || null,
        profile,
        notes: v.notes || '',
        custom_data: v.custom_data && typeof v.custom_data === 'object' ? v.custom_data : {},
        last_seen_at: v.last_seen_at || vConvs[0]?.updated_at || v.created_at,
        created_at: v.created_at,
        conversations_count: vConvs.length,
        open_count: vConvs.filter((c) => c.status !== 'resolved').length,
        conversations: vConvs.slice(0, 20)
      };
    });

    if (profileFilter && profileFilter !== 'all') {
      contacts = contacts.filter((c) => c.profile === profileFilter);
    }
    if (q) {
      contacts = contacts.filter((c) => {
        const hay = `${c.display_name ?? ''} ${c.email ?? ''} ${c.brand_name ?? ''} ${c.bot_name ?? ''} ${c.notes ?? ''} ${JSON.stringify(c.custom_data)}`.toLowerCase();
        return hay.includes(q);
      });
    }

    return NextResponse.json({
      contacts,
      brands: brandsRows ?? [],
      bots: Array.from(catalogMap.values())
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[admin/contacts GET]', err);
    return NextResponse.json({ error: 'Impossible de charger l’annuaire contacts.' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/contacts
 * Met à jour la fiche d'un contact (nom, e-mail, profil, notes permanentes).
 */
export async function PATCH(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    await requireAdmin();
    const body = await req.json().catch(() => null);
    const id = typeof body?.id === 'string' ? body.id : '';
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Identifiant contact invalide.' }, { status: 400 });
    }

    const updates: Record<string, unknown> = {};
    if (typeof body.display_name === 'string') updates.display_name = body.display_name.trim().slice(0, 80) || null;
    if (typeof body.email === 'string') updates.email = body.email.trim().toLowerCase().slice(0, 120) || null;
    if (typeof body.notes === 'string') updates.notes = body.notes.slice(0, 2000);
    if (typeof body.profile === 'string') updates.profile = normalizeProfileKey(body.profile);

    const db = supabaseAdmin();
    const { error } = await db.from('visitors').update(updates as any).eq('id', id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Impossible de mettre à jour ce contact.' }, { status: 500 });
  }
}
