-- 0020_profiles_and_scoped_rag.sql
-- Lumi Studio par Profils & Cloisonnement strict du RAG (plateforme d'examens) :
-- 1. Audiences par article (all / visiteur / candidat / intervenant / gestionnaire)
-- 2. RPC pgvector cloisonnée `match_articles_scoped` (filtrage SQL DUR avant LIMIT)
-- 3. Profil & métadonnées vérifiées HMAC sur `visitors` et `conversations`

-- ── 1. Base de connaissances : audiences par article ──────────────────────────
alter table public.articles
  add column if not exists audiences text[] not null default array['all']::text[];

create index if not exists articles_audiences_gin_idx on public.articles using gin (audiences);

-- ── 2. RPC RAG hybride cloisonnée par profil (filtrage SQL dur) ───────────────
create or replace function public.match_articles_scoped(
  query_embedding vector(1024),
  query_text text default '',
  allowed_audiences text[] default array['all']::text[],
  match_count int default 8
)
returns table (
  id uuid,
  title text,
  content text,
  category text,
  tags text[],
  audiences text[],
  similarity float,
  lexical_rank float
)
language sql
stable
set search_path = public, pg_temp
as $$
  with scoped as (
    select a.*
    from public.articles a
    where a.audiences && allowed_audiences
  ),
  semantic as (
    select
      a.id,
      1 - (a.embedding <=> query_embedding) as sim
    from scoped a
    where a.embedding is not null
    order by a.embedding <=> query_embedding
    limit greatest(match_count * 2, 16)
  ),
  lexical as (
    select
      a.id,
      ts_rank_cd(
        to_tsvector('french', coalesce(a.title, '') || ' ' || coalesce(a.content, '')),
        websearch_to_tsquery('french', query_text)
      )::float as lrank
    from scoped a
    where length(trim(coalesce(query_text, ''))) >= 2
      and to_tsvector('french', coalesce(a.title, '') || ' ' || coalesce(a.content, ''))
          @@ websearch_to_tsquery('french', query_text)
    limit greatest(match_count * 2, 16)
  ),
  combined as (
    select
      coalesce(s.id, l.id) as id,
      coalesce(s.sim, 0.0)::float as similarity,
      coalesce(l.lrank, 0.0)::float as lexical_rank
    from semantic s
    full outer join lexical l on l.id = s.id
  )
  select
    a.id,
    a.title,
    a.content,
    a.category,
    a.tags,
    a.audiences,
    c.similarity,
    c.lexical_rank
  from combined c
  join scoped a on a.id = c.id
  order by (c.similarity * 0.75 + least(c.lexical_rank, 1.0) * 0.25) desc
  limit match_count;
$$;

revoke execute on function public.match_articles_scoped(vector, text, text[], int) from public, anon, authenticated;
grant execute on function public.match_articles_scoped(vector, text, text[], int) to service_role;

-- ── 3. Profil & contexte vérifié sur visiteurs et conversations ───────────────
alter table public.visitors
  add column if not exists profile text not null default 'visiteur',
  add column if not exists external_id text,
  add column if not exists custom_data jsonb not null default '{}'::jsonb,
  add column if not exists profile_verified boolean not null default false;

alter table public.conversations
  add column if not exists visitor_profile text not null default 'visiteur',
  add column if not exists custom_context jsonb not null default '{}'::jsonb;

create index if not exists conversations_visitor_profile_idx on public.conversations (visitor_profile, updated_at desc);
