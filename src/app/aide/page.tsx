import type { Metadata } from 'next';
import Script from 'next/script';
import { loadPublicHelpCenter } from '@/lib/help-center';
import { HelpCenterClient } from '@/components/help-center-client';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Centre d’aide · Luminae',
  description: 'Guides, réponses vérifiées et assistance support.'
};

export default async function AidePage({
  searchParams
}: {
  searchParams: Promise<{ brand?: string; key?: string }>;
}) {
  const params = await searchParams;
  const payload = await loadPublicHelpCenter({
    brandSlug: params.brand ?? null,
    siteKey: params.key ?? null
  }).catch(() => ({
    brand: { id: null, slug: null, name: 'Luminae', logo_url: null, accent_color: '#0B7A6E', site_key: null },
    categories: [],
    articles: []
  }));

  return (
    <>
      <HelpCenterClient
        brandName={payload.brand.name}
        brandLogoUrl={payload.brand.logo_url}
        accentColor={payload.brand.accent_color}
        siteKey={payload.brand.site_key}
        brandSlug={payload.brand.slug}
        initialArticles={payload.articles}
        categories={payload.categories}
      />
      <Script
        src="/embed.js"
        data-luminae-key={payload.brand.site_key ?? undefined}
        strategy="afterInteractive"
      />
    </>
  );
}
