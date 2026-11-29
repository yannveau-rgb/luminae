import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { enforce, getRuntimeSecuritySettings, isDisposableEmail, WIDGET_RULES } from '@/lib/rate-limit';
import {
  interpolateProfileText,
  normalizeProfileKey,
  resolveProfilesMap,
  sanitizeCustomMetadata
} from '@/lib/profiles';
import { verifyIdentitySignature } from '@/lib/profile-hmac';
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
    const {
      token,
      conversationId,
      name,
      email,
      company,
      phone,
      subject,
      profile,
      external_id,
      metadata,
      signature,
      issued_at
    } = body as {
      token?: string;
      conversationId?: string;
      name?: string;
      email?: string;
      company?: string;
      phone?: string;
      subject?: string;
      profile?: string;
      external_id?: string;
      metadata?: unknown;
      signature?: string;
      issued_at?: number;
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
    const cleanEmail = stripCtrl(email, 80).toLowerCase();
    const cleanCompany = stripCtrl(company, 60);
    const cleanPhone = stripCtrl(phone, 30);
    const cleanSubject = stripCtrl(subject, 140);
    const cleanExternalId = stripCtrl(external_id, 80);
    const cleanMetadata = sanitizeCustomMetadata(metadata);

    if (cleanEmail) {
      const sec = await getRuntimeSecuritySettings();
      if (sec.block_disposable_emails && isDisposableEmail(cleanEmail)) {
        return NextResponse.json(
          { error: 'Les adresses e-mail temporaires ou jetables ne sont pas acceptées. Veuillez saisir une adresse valide.' },
          { status: 400 }
        );
      }
    }

    // Vérification HMAC anti-usurpation de profil (si LUMINAE_IDENTITY_SECRET est configuré)
    const requestedProfile = normalizeProfileKey(profile);
    const sigCheck = verifyIdentitySignature({
      externalId: cleanExternalId || null,
      profile: requestedProfile,
      issuedAt: typeof issued_at === 'number' ? issued_at : null,
      signature: typeof signature === 'string' ? signature : null
    });
    const effectiveProfile =
      sigCheck.strictEnforced && !sigCheck.verified ? 'visiteur' : requestedProfile;

    const displayName = (cleanName || 'Visiteur').slice(0, 60);

    const db = supabaseAdmin();
    const contact: Record<string, unknown> = {
      ...(cleanEmail ? { email: cleanEmail } : {}),
      ...(cleanPhone ? { phone: cleanPhone } : {}),
      ...(cleanCompany ? { company: cleanCompany } : {}),
      ...(cleanSubject ? { subject: cleanSubject } : {})
    };
    const profileFields: Record<string, unknown> = {
      ...(profile ? { profile: effectiveProfile, profile_verified: sigCheck.verified } : {}),
      ...(cleanExternalId ? { external_id: cleanExternalId } : {}),
      ...(Object.keys(cleanMetadata).length > 0 ? { custom_data: cleanMetadata } : {})
    };

    async function save(mode: 'full' | 'contact' | 'minimal') {
      return db
        .from('visitors')
        .upsert(
          {
            token: token as string,
            display_name: displayName,
            last_seen_at: new Date().toISOString(),
            ...(mode === 'full' ? { ...contact, ...profileFields } : mode === 'contact' ? contact : {})
          } as any,
          { onConflict: 'token' }
        )
        .select('id, display_name')
        .single();
    }

    let { data: visitor, error } = await save('full');
    let contactSaved = true;

    if (error && (error.code === 'PGRST204' || /column|schema cache/i.test(error.message))) {
      ({ data: visitor, error } = await save('contact'));
    }
    if (error && (error.code === 'PGRST204' || /column|schema cache/i.test(error.message))) {
      console.warn('[widget/identify] colonnes de contact absentes, repli sur le prénom :', error.message);
      contactSaved = false;
      ({ data: visitor, error } = await save('minimal'));
    }

    if (error) throw new Error(error.message);
    if (!visitor) {
      return NextResponse.json({ error: 'Visiteur introuvable.' }, { status: 404 });
    }

    // Met à jour la conversation active si un profil ou des métadonnées ont été transmis
    if (isUuid(conversationId) && (profile || Object.keys(cleanMetadata).length > 0)) {
      await db
        .from('conversations')
        .update({
          ...(profile ? { visitor_profile: effectiveProfile } : {}),
          ...(Object.keys(cleanMetadata).length > 0 ? { custom_context: cleanMetadata } : {})
        } as any)
        .eq('id', conversationId)
        .eq('visitor_id', visitor.id);
    }

    // Personnalisation immédiate de l'accueil et des suggestions selon le profil
    let profileWelcome: string | null = null;
    let profileSuggestions: string[] | null = null;
    if (profile) {
      const { data: s } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
      const prof = resolveProfilesMap(s?.suggestions)[effectiveProfile];
      // {{os}}, {{navigateur}}… sont proposés dans l'éditeur de profil : sans le
      // contexte de la conversation ils restaient vides dans l'accueil.
      const { data: convRow } = isUuid(conversationId)
        ? await db
            .from('conversations')
            .select('*')
            .eq('id', conversationId)
            .eq('visitor_id', visitor.id)
            .maybeSingle()
        : { data: null };
      const c = (convRow ?? {}) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
      profileWelcome = interpolateProfileText(prof.welcomeMessage, {
        name: cleanName || visitor.display_name,
        metadata: cleanMetadata,
        deviceContext: {
          os: str(c.os),
          browser: str(c.browser),
          device: str(c.device_type),
          pageUrl: str(c.source_url),
          language: str(c.visitor_lang)
        }
      });
      profileSuggestions = prof.suggestions;
    }

    // La boîte de réception affiche le nom : elle doit se rafraîchir sans
    // attendre le message suivant.
    await broadcast('inbox:all', 'inbox:update', { visitor_id: visitor.id });

    return NextResponse.json({
      visitorName: visitor.display_name,
      contactSaved,
      profile: effectiveProfile,
      profileVerified: sigCheck.verified,
      profileWelcome,
      profileSuggestions
    });
  } catch (err) {
    console.error('[widget/identify]', err);
    return NextResponse.json({ error: 'Le prénom n’a pas pu être enregistré.' }, { status: 500 });
  }
}
