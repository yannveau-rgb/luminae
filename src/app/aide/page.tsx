import type { Metadata } from 'next';
import Script from 'next/script';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { HelpCenterClient } from '@/components/help-center-client';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Centre d’aide · Luminae',
  description: 'Guides, réponses vérifiées et assistance support.'
};

export default async function AidePage() {
  const db = supabaseAdmin();
  const [scopedArticlesRes, { data: settings }] = await Promise.all([
    db
      .from('articles')
      .select('id, title, content, category, tags, updated_at')
      .overlaps('audiences', ['all', 'visiteur'])
      .order('updated_at', { ascending: false })
      .limit(200),
    db.from('bot_settings').select('bot_name').eq('id', 1).maybeSingle()
  ]);

  let articles = scopedArticlesRes.data;
  if (scopedArticlesRes.error) {
    // Repli sécurisé : on conserve impérativement le filtre d'audience pour ne jamais exposer d'articles internes
    console.error('[aide] Erreur chargement articles publics :', scopedArticlesRes.error.message);
    const fb = await db
      .from('articles')
      .select('id, title, content, category, tags, updated_at')
      .overlaps('audiences', ['all', 'visiteur'])
      .order('updated_at', { ascending: false })
      .limit(200);
    articles = fb.error ? [] : fb.data;
  }

  const list = articles ?? [];
  const categories = Array.from(
    new Set(list.map((a) => (a.category ?? '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'fr'));

  return (
    <>
      <HelpCenterClient
        brandName={settings?.bot_name || 'Luminae'}
        initialArticles={list}
        categories={categories}
      />
      <Script src="/embed.js" strategy="afterInteractive" />
    </>
  );
}
