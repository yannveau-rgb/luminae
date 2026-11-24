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
  const [{ data: articles }, { data: settings }] = await Promise.all([
    db
      .from('articles')
      .select('id, title, content, category, tags, updated_at')
      .order('updated_at', { ascending: false })
      .limit(200),
    db.from('bot_settings').select('bot_name').eq('id', 1).maybeSingle()
  ]);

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
