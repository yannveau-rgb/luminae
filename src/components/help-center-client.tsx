'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { parseMarkdownMedia } from '@/lib/markdown-media';

interface PublicArticle {
  id: string;
  title: string;
  content: string;
  category: string | null;
  tags: string[] | null;
  updated_at: string;
}

export function HelpCenterClient({
  brandName,
  brandLogoUrl,
  accentColor = '#0B7A6E',
  siteKey,
  brandSlug,
  initialArticles,
  categories
}: {
  brandName: string;
  brandLogoUrl?: string | null;
  accentColor?: string;
  siteKey?: string | null;
  brandSlug?: string | null;
  initialArticles: PublicArticle[];
  categories: string[];
}) {
  const widgetHref = siteKey ? `/widget?key=${encodeURIComponent(siteKey)}` : '/widget';
  const aideHref = brandSlug ? `/aide?brand=${encodeURIComponent(brandSlug)}` : siteKey ? `/aide?key=${encodeURIComponent(siteKey)}` : '/aide';
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (hash.startsWith('#article-')) {
      const id = hash.replace('#article-', '');
      if (initialArticles.some((a) => a.id === id)) {
        setOpenId(id);
      }
    }
  }, [initialArticles]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    return initialArticles.filter((a) => {
      if (selectedCategory && (a.category ?? '').trim() !== selectedCategory) return false;
      if (terms.length === 0) return true;
      const hay = `${a.title} ${a.content} ${a.category ?? ''} ${(a.tags ?? []).join(' ')}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [initialArticles, query, selectedCategory]);

  return (
    <div className="min-h-screen bg-mist-50 text-ink">
      {/* En-tête */}
      <header className="border-b border-mist-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 sm:px-6">
          <Link href={aideHref} className="flex items-center gap-2 font-display text-base font-bold text-ink">
            {brandLogoUrl ? (
              <img
                src={brandLogoUrl}
                alt={brandName}
                className="h-8 w-8 rounded-xl border border-mist-200 object-cover"
              />
            ) : (
              <span
                className="flex h-8 w-8 items-center justify-center rounded-xl text-xs font-bold text-white"
                style={{ backgroundColor: accentColor || '#0B7A6E' }}
              >
                {brandName.slice(0, 1).toUpperCase() || 'L'}
              </span>
            )}
            <span>{brandName} · Centre d’aide</span>
          </Link>
          <Link
            href={widgetHref}
            className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shadow-card transition hover:opacity-90"
            style={{ backgroundColor: accentColor || '#0B7A6E' }}
          >
            <Icon name="inbox" className="h-3.5 w-3.5" />
            <span>Contacter le support</span>
          </Link>
        </div>
      </header>

      {/* Hero recherche */}
      <section className="border-b border-mist-200 bg-gradient-to-b from-white to-mist-50 px-4 py-10 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            Comment pouvons-nous vous aider ?
          </h1>
          <p className="mt-2 text-sm text-ink-500">
            Parcourez nos guides et réponses vérifiées, synchronisés en temps réel avec notre base de connaissances.
          </p>
          <div className="relative mt-6">
            <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un guide, une erreur, un sujet…"
              className="h-12 w-full rounded-2xl border border-mist-300 bg-white pl-10 pr-4 text-sm text-ink shadow-card outline-none transition focus:border-lagoon-500 focus:ring-4 focus:ring-lagoon-500/15"
            />
          </div>

          {categories.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCategory('')}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium transition',
                  selectedCategory === ''
                    ? 'bg-ink-900 text-white'
                    : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                )}
              >
                Toutes ({initialArticles.length})
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat === selectedCategory ? '' : cat)}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs font-medium transition',
                    selectedCategory === cat
                      ? 'bg-lagoon-600 text-white'
                      : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                  )}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Liste d'articles */}
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-mist-200 bg-white p-10 text-center shadow-card">
            <p className="text-sm font-semibold text-ink">Aucun article ne correspond à votre recherche.</p>
            <p className="mt-1 text-xs text-ink-500">
              Notre assistant IA et notre équipe support peuvent vous répondre directement.
            </p>
            <Link
              href="/widget"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-lagoon-600 px-4 py-2 text-xs font-semibold text-white hover:bg-lagoon-700"
            >
              Ouvrir le chat support
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((art) => {
              const isOpen = openId === art.id;
              const media = parseMarkdownMedia(art.content);
              return (
                <article
                  key={art.id}
                  id={`article-${art.id}`}
                  className="overflow-hidden rounded-2xl border border-mist-200 bg-white shadow-card transition hover:border-mist-300"
                >
                  <button
                    type="button"
                    onClick={() => setOpenId(isOpen ? null : art.id)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {art.category && (
                          <span className="rounded-md bg-lagoon-50 px-2 py-0.5 text-2xs font-semibold text-lagoon-700">
                            {art.category}
                          </span>
                        )}
                        <h2 className="text-sm font-semibold text-ink">{art.title}</h2>
                      </div>
                      {!isOpen && (
                        <p className="mt-1 line-clamp-1 text-xs text-ink-500">{media.text || art.content}</p>
                      )}
                    </div>
                    <Icon
                      name="chevron-down"
                      className={cn('h-4 w-4 shrink-0 text-ink-400 transition-transform', isOpen && 'rotate-180')}
                    />
                  </button>

                  {isOpen && (
                    <div className="space-y-3 border-t border-mist-100 bg-mist-50/40 px-5 py-4">
                      {media.text && (
                        <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink-700">{media.text}</div>
                      )}
                      {media.images.length > 0 && (
                        <div className="grid gap-3 sm:grid-cols-2">
                          {media.images.map((img, idx) => (
                            <a
                              key={`${img.url}-${idx}`}
                              href={img.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="overflow-hidden rounded-xl border border-mist-200 bg-white shadow-card transition hover:border-lagoon-400"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={img.url}
                                alt={img.alt || art.title}
                                className="max-h-72 w-full object-contain"
                                loading="lazy"
                              />
                            </a>
                          ))}
                        </div>
                      )}
                      {media.videos.length > 0 && (
                        <div className="space-y-3">
                          {media.videos.map((vid, idx) => (
                            <div key={`${vid.url}-${idx}`} className="overflow-hidden rounded-xl border border-mist-200 bg-white p-2.5 shadow-card">
                              <p className="mb-1.5 text-xs font-semibold text-ink-700">{vid.title}</p>
                              <video
                                src={vid.url}
                                controls
                                playsInline
                                preload="metadata"
                                className="max-h-80 w-full rounded-lg bg-ink-950"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                      {media.links.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {media.links.map((lk, idx) => (
                            <a
                              key={`${lk.url}-${idx}`}
                              href={lk.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-lagoon-200 bg-lagoon-50 px-3 py-1 text-xs font-medium text-lagoon-700 hover:bg-lagoon-100"
                            >
                              <span>{lk.label}</span>
                            </a>
                          ))}
                        </div>
                      )}
                      {Array.isArray(art.tags) && art.tags.length > 0 && (
                        <div className="pt-1 flex flex-wrap gap-1.5">
                          {art.tags.map((t) => (
                            <span key={t} className="rounded-full bg-mist-100 px-2 py-0.5 text-2xs text-ink-500">
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
