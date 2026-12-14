import { supabaseAdmin } from '@/lib/supabase/admin';

export interface RgpdRequest {
  id: string;
  brand_id?: string | null;
  bot_id?: string | null;
  visitor_id: string | null;
  visitor_name: string | null;
  conversation_id?: string | null;
  source_url?: string | null;
  status: 'pending' | 'processed';
  requested_at: string;
  processed_at?: string | null;
  processed_by?: string | null;
}

/**
 * Récupère la liste des demandes RGPD depuis la table dédiée `public.rgpd_requests`.
 */
export async function getRgpdRequests(): Promise<RgpdRequest[]> {
  try {
    const db = supabaseAdmin();
    const { data, error } = await db
      .from('rgpd_requests')
      .select('*')
      .order('requested_at', { ascending: false })
      .limit(200);
    if (!error && Array.isArray(data)) {
      return data.map((r) => ({
        id: r.id,
        brand_id: r.brand_id,
        bot_id: r.bot_id,
        visitor_id: r.visitor_id,
        visitor_name: r.visitor_name,
        conversation_id: r.conversation_id,
        source_url: r.source_url,
        status: r.status === 'processed' ? 'processed' : 'pending',
        requested_at: r.requested_at,
        processed_at: r.processed_at,
        processed_by: r.processed_by
      }));
    }
  } catch (err) {
    console.warn('[rgpd-store] Erreur lecture demandes:', err);
  }
  return [];
}

/**
 * Enregistre une nouvelle demande d'effacement RGPD.
 */
export async function createRgpdRequest(req: {
  brand_id?: string | null;
  bot_id?: string | null;
  visitor_id: string;
  visitor_name?: string | null;
  conversation_id?: string | null;
  source_url?: string | null;
}): Promise<RgpdRequest> {
  const db = supabaseAdmin();

  const { data, error } = await db
    .from('rgpd_requests')
    .insert({
      brand_id: req.brand_id ?? null,
      bot_id: req.bot_id ?? null,
      visitor_id: req.visitor_id,
      visitor_name: req.visitor_name ?? 'Visiteur',
      conversation_id: req.conversation_id ?? null,
      source_url: req.source_url ?? null,
      status: 'pending'
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? 'Échec création demande RGPD');
  }

  return {
    id: data.id,
    brand_id: data.brand_id,
    bot_id: data.bot_id,
    visitor_id: data.visitor_id,
    visitor_name: data.visitor_name,
    conversation_id: data.conversation_id,
    source_url: data.source_url,
    status: 'pending',
    requested_at: data.requested_at
  };
}

/**
 * Marque une demande RGPD comme traitée (anonymisation du libellé).
 */
export async function markRgpdProcessed(requestId: string, agentName: string): Promise<boolean> {
  const db = supabaseAdmin();
  const { error } = await db
    .from('rgpd_requests')
    .update({
      visitor_name: 'Visiteur anonymisé',
      status: 'processed',
      processed_at: new Date().toISOString(),
      processed_by: agentName
    })
    .eq('id', requestId);
  return !error;
}
