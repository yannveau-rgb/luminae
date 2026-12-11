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
import { authenticateWidgetAction } from '@/lib/widget-context';
import { getBotWithBrand } from '@/lib/multi-brand';

/**
 * POST /api/widget/identify
 * Enregistre les coordonnées et le profil du visiteur sur SON bot uniquement.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const {
      token,
      contextToken,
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
      contextToken?: string;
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

    const auth = await authenticateWidgetAction({
      req,
      token,
      contextToken,
      conversationId: isUuid(conversationId) ? conversationId : null
    });
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { ctx } = auth;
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

    const db = supabaseAdmin();
    let siteSecret: string | null = null;
    if (ctx.siteId) {
      const { data: siteRow } = await db
        .from('brand_sites')
        .select('identity_secret')
        .eq('id', ctx.siteId)
        .maybeSingle();
      siteSecret = siteRow?.identity_secret ?? null;
    }

    const requestedProfile = normalizeProfileKey(profile);
    const sigCheck = verifyIdentitySignature({
      externalId: cleanExternalId || null,
      profile: requestedProfile,
      issuedAt: typeof issued_at === 'number' ? issued_at : null,
      signature: typeof signature === 'string' ? signature : null,
      secretOverride: siteSecret
    });
    const effectiveProfile =
      sigCheck.strictEnforced && !sigCheck.verified ? 'visiteur' : requestedProfile;

    const displayName = (cleanName || ctx.visitor.display_name || 'Visiteur').slice(0, 60);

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

    const { data: visitor, error } = await db
      .from('visitors')
      .update({
        display_name: displayName,
        last_seen_at: new Date().toISOString(),
        ...contact,
        ...profileFields
      } as any)
      .eq('id', ctx.visitorId)
      .eq('bot_id', ctx.botId)
      .select('id, display_name')
      .single();

    if (error || !visitor) {
      throw new Error(error?.message ?? 'Visiteur introuvable');
    }

    if (isUuid(conversationId) && (profile || Object.keys(cleanMetadata).length > 0)) {
      await db
        .from('conversations')
        .update({
          ...(profile ? { visitor_profile: effectiveProfile } : {}),
          ...(Object.keys(cleanMetadata).length > 0 ? { custom_context: cleanMetadata } : {})
        } as any)
        .eq('id', conversationId)
        .eq('visitor_id', ctx.visitorId)
        .eq('bot_id', ctx.botId);
    }

    let profileWelcome: string | null = null;
    let profileSuggestions: string[] | null = null;
    if (profile) {
      const bundle = await getBotWithBrand(ctx.botId);
      const prof = resolveProfilesMap({ profiles: bundle?.bot.profiles_config })[effectiveProfile];
      const { data: convRow } = isUuid(conversationId)
        ? await db
            .from('conversations')
            .select('*')
            .eq('id', conversationId)
            .eq('visitor_id', ctx.visitorId)
            .eq('bot_id', ctx.botId)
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

    await broadcast('inbox:all', 'inbox:update', {
      visitor_id: visitor.id,
      brand_id: ctx.brandId,
      bot_id: ctx.botId
    });

    return NextResponse.json({
      visitorName: visitor.display_name,
      contactSaved: true,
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
