import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';

/**
 * POST /api/widget/identify
 * Enregistre les coordonnées que le visiteur accepte de donner dans le
 * formulaire pré-chat.
 *
 * Chaque donnée a sa colonne depuis la migration 0017 : l'e-mail, le téléphone
 * et la société ne sont plus concaténés dans `display_name` (SEC-N5). Le
 * `display_name` reste le prénom, ce qui suffit à personnaliser l'inbox.
 *
 * Les colonnes ne sont écrites que si la valeur est fournie : un visiteur qui
 * revient sans remplir le formulaire ne perd pas ses coordonnées précédentes.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, name, email, company, phone, subject } = body as {
      token?: string;
      name?: string;
      email?: string;
      company?: string;
      phone?: string;
      subject?: string;
    };
    if (!isUuid(token)) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.identify, req, token);
    if (limited) return limited;

    const stripCtrl = (val: unknown, max: number) => {
      let s = '';
      for (const ch of (val ?? '').toString()) {
        const code = ch.codePointAt(0) ?? 0;
        if (code >= 32 && code !== 127) s += ch;
      }
      return s.trim().slice(0, max);
    };

    const cleanName = stripCtrl(name, 60);
    const cleanEmail = stripCtrl(email, 80);
    const cleanCompany = stripCtrl(company, 60);
    const cleanPhone = stripCtrl(phone, 30);
    const cleanSubject = stripCtrl(subject, 140);

    const displayName = (cleanName || 'Visiteur').slice(0, 60);

    const db = supabaseAdmin();
    const contact = {
      ...(cleanEmail ? { email: cleanEmail } : {}),
      ...(cleanPhone ? { phone: cleanPhone } : {}),
      ...(cleanCompany ? { company: cleanCompany } : {}),
      ...(cleanSubject ? { subject: cleanSubject } : {})
    };

    async function save(withContact: boolean) {
      return db
        .from('visitors')
        .upsert(
          {
            token: token as string,
            display_name: displayName,
            last_seen_at: new Date().toISOString(),
            ...(withContact ? contact : {})
          },
          { onConflict: 'token' }
        )
        .select('id, display_name')
        .single();
    }

    let { data: visitor, error } = await save(true);
    let contactSaved = true;

    // Déploiement en avance sur la migration 0017 : les colonnes n'existent pas
    // encore. On n'immobilise pas le visiteur pour autant — son prénom est
    // enregistré et le widget lui dit explicitement que le reste n'a pas été
    // conservé (plutôt qu'une perte silencieuse).
    if (error && (error.code === 'PGRST204' || /column|schema cache/i.test(error.message))) {
      console.warn('[widget/identify] colonnes de contact absentes, repli sur le prénom :', error.message);
      contactSaved = false;
      ({ data: visitor, error } = await save(false));
    }

    if (error) throw new Error(error.message);
    if (!visitor) {
      return NextResponse.json({ error: 'Visiteur introuvable.' }, { status: 404 });
    }

    // La boîte de réception affiche le nom : elle doit se rafraîchir sans
    // attendre le message suivant.
    await broadcast('inbox:all', 'inbox:update', { visitor_id: visitor.id });

    return NextResponse.json({ visitorName: visitor.display_name, contactSaved });
  } catch (err) {
    console.error('[widget/identify]', err);
    return NextResponse.json({ error: 'Le prénom n’a pas pu être enregistré.' }, { status: 500 });
  }
}
