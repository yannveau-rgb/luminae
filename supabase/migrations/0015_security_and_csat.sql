-- 0015 — Durcissement sécurité (Rate-limit, Realtime RLS, CSAT & Index HNSW)
--
-- Corrige quatre points identifiés lors de l'audit :
--  1. SEC-C03 : révocation de EXECUTE sur PUBLIC pour `rate_limit_hit` et
--     `rate_limit_gc`, et validation des bornes `p_limit` / `p_window_seconds`.
--  2. SEC-C02 : les policies de `realtime.messages` interrogeaient directement
--     `public.agents`, `public.conversations` et `public.visitors` qui sont en
--     RLS strict sans policy SELECT pour `authenticated`. Passage par des
--     fonctions `SECURITY DEFINER` dédiées et ajout des policies INSERT pour la
--     co-navigation en canal privé.
--  3. MED-01 : élargissement de la contrainte `message_feedback_value_check`
--     pour accepter les évaluations CSAT (`csat:1` à `csat:5:...`).
--  4. Performance RAG : index vectoriel HNSW sur `articles.embedding`.

-- ── 1. Durcissement des fonctions de limitation de débit (SEC-C03) ──────────
create or replace function public.rate_limit_hit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  if p_bucket is null or length(trim(p_bucket)) = 0 or p_limit <= 0 or p_window_seconds <= 0 then
    raise exception 'rate_limit_hit: invalid parameters';
  end if;

  insert into public.rate_limits as rl (bucket, window_start, count)
  values (p_bucket, now(), 1)
  on conflict (bucket) do update
    set count = case
          when rl.window_start < now() - make_interval(secs => p_window_seconds) then 1
          else rl.count + 1
        end,
        window_start = case
          when rl.window_start < now() - make_interval(secs => p_window_seconds) then now()
          else rl.window_start
        end
  returning rl.count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke execute on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;

revoke execute on function public.rate_limit_gc() from public, anon, authenticated;
grant execute on function public.rate_limit_gc() to service_role;

-- ── 2. Fonctions SECURITY DEFINER pour les policies Realtime (SEC-C02) ──────
create or replace function public.is_authenticated_agent()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.agents a where a.auth_user_id = auth.uid()
  );
$$;

revoke execute on function public.is_authenticated_agent() from public, anon;
grant execute on function public.is_authenticated_agent() to authenticated, service_role;

create or replace function public.current_agent_id()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select a.id::text from public.agents a where a.auth_user_id = auth.uid() limit 1;
$$;

revoke execute on function public.current_agent_id() from public, anon;
grant execute on function public.current_agent_id() to authenticated, service_role;

create or replace function public.is_conversation_owner(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.conversations c
    join public.visitors v on v.id = c.visitor_id
    where v.auth_user_id = auth.uid()
      and p_topic = 'conv:' || c.id::text
  );
$$;

revoke execute on function public.is_conversation_owner(text) from public, anon;
grant execute on function public.is_conversation_owner(text) to authenticated, service_role;

-- Mise à jour des policies SELECT et INSERT sur realtime.messages
drop policy if exists "visiteur recoit sa conversation" on realtime.messages;
create policy "visiteur recoit sa conversation"
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and public.is_conversation_owner(realtime.topic())
  );

drop policy if exists "visiteur emet sur sa conversation" on realtime.messages;
create policy "visiteur emet sur sa conversation"
  on realtime.messages
  for insert
  to authenticated
  with check (
    extension = 'broadcast'
    and public.is_conversation_owner(realtime.topic())
  );

drop policy if exists "agent recoit ses canaux" on realtime.messages;
create policy "agent recoit ses canaux"
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and public.is_authenticated_agent()
    and (
      realtime.topic() = 'inbox:all'
      or realtime.topic() like 'conv:%'
      or realtime.topic() = 'agent:' || coalesce(public.current_agent_id(), '-')
    )
  );

drop policy if exists "agent emet sur ses canaux" on realtime.messages;
create policy "agent emet sur ses canaux"
  on realtime.messages
  for insert
  to authenticated
  with check (
    extension = 'broadcast'
    and public.is_authenticated_agent()
    and (
      realtime.topic() = 'inbox:all'
      or realtime.topic() like 'conv:%'
      or realtime.topic() = 'agent:' || coalesce(public.current_agent_id(), '-')
    )
  );

-- ── 3. Support des évaluations CSAT dans message_feedback (MED-01) ──────────
alter table public.message_feedback
  drop constraint if exists message_feedback_value_check;

alter table public.message_feedback
  add constraint message_feedback_value_check
  check (value in ('up', 'down') or value like 'csat:%');

-- ── 4. Index vectoriel HNSW & Full-Text Français (RAG Hybride RRF) ──────────
create index if not exists articles_embedding_hnsw_idx
  on public.articles using hnsw (embedding vector_cosine_ops);

create index if not exists articles_fts_french_idx
  on public.articles
  using gin (
    to_tsvector(
      'french',
      coalesce(title, '') || ' ' || coalesce(category, '') || ' ' || coalesce(content, '')
    )
  );

-- Recherche hybride combinant similarité vectorielle (pgvector) et recherche
-- lexicale plein-texte française (ts_rank_cd) via Reciprocal Rank Fusion (RRF).
create or replace function public.match_articles_hybrid(
  query_embedding vector(1024),
  query_text text default '',
  match_count int default 8
)
returns table (
  id uuid,
  title text,
  content text,
  category text,
  tags text[],
  similarity float,
  lexical_rank float
)
language sql
stable
set search_path = public, pg_temp
as $$
  with semantic as (
    select
      a.id,
      1 - (a.embedding <=> query_embedding) as sim,
      row_number() over (order by a.embedding <=> query_embedding) as sem_pos
    from public.articles a
    where a.embedding is not null
    order by a.embedding <=> query_embedding
    limit greatest(match_count * 3, 20)
  ),
  lexical as (
    select
      a.id,
      ts_rank_cd(
        to_tsvector('french', coalesce(a.title, '') || ' ' || coalesce(a.category, '') || ' ' || coalesce(a.content, '')),
        websearch_to_tsquery('french', query_text)
      ) as lex,
      row_number() over (
        order by ts_rank_cd(
          to_tsvector('french', coalesce(a.title, '') || ' ' || coalesce(a.category, '') || ' ' || coalesce(a.content, '')),
          websearch_to_tsquery('french', query_text)
        ) desc
      ) as lex_pos
    from public.articles a
    where length(trim(coalesce(query_text, ''))) > 1
      and to_tsvector('french', coalesce(a.title, '') || ' ' || coalesce(a.category, '') || ' ' || coalesce(a.content, ''))
          @@ websearch_to_tsquery('french', query_text)
    limit greatest(match_count * 3, 20)
  )
  select
    a.id,
    a.title,
    a.content,
    a.category,
    a.tags,
    coalesce(s.sim, 0.0)::float as similarity,
    coalesce(l.lex, 0.0)::float as lexical_rank
  from public.articles a
  left join semantic s on s.id = a.id
  left join lexical l on l.id = a.id
  where s.id is not null or l.id is not null
  order by
    (coalesce(1.0 / (60 + s.sem_pos), 0.0) + coalesce(1.0 / (60 + l.lex_pos), 0.0)) desc,
    coalesce(s.sim, 0.0) desc
  limit match_count;
$$;

