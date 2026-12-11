-- 0024 — Migration idempotente des données existantes vers l'architecture Multi-Marques & Multi-Bots
-- Garantit 0 perte de données et 0 rupture :
--  1. Crée l'organisation, la marque, le bot (is_default = true) et le site par défaut à partir de bot_settings (id = 1).
--  2. Rattache tous les articles existants au bot par défaut en mode 'scoped' (aucune fuite vers de futures marques).
--  3. Migre les workflows linéaires et visuels du JSONB bot_settings.suggestions vers public.workflows + workflow_bots.
--  4. Migre les demandes RGPD vers public.rgpd_requests.
--  5. Rattache visitors, conversations et call_logs existants à la marque et au bot par défaut.
--  6. Scoppe l'unicité du token visiteur par bot : UNIQUE (bot_id, token).

do $$
declare
  v_org_id uuid;
  v_brand_id uuid;
  v_bot_id uuid;
  v_site_id uuid;
  v_bs record;
  v_store jsonb := '{}'::jsonb;
  v_company jsonb := '{}'::jsonb;
  v_suggestions text[] := array[]::text[];
  v_wf jsonb;
  v_rgpd jsonb;
  v_wf_id uuid;
  v_allowed_domains text[] := array[]::text[];
  v_raw_domains text;
  v_org_settings jsonb := '{}'::jsonb;
  v_brand_integrations jsonb := '{}'::jsonb;
begin
  select * into v_bs from public.bot_settings where id = 1;

  if v_bs is not null and v_bs.suggestions is not null then
    if jsonb_typeof(v_bs.suggestions) = 'object' then
      v_store := v_bs.suggestions;
      if jsonb_typeof(v_store -> 'initial_suggestions') = 'array' then
        select coalesce(array_agg(elem), array[]::text[])
          into v_suggestions
          from jsonb_array_elements_text(v_store -> 'initial_suggestions') as elem;
      end if;
    elsif jsonb_typeof(v_bs.suggestions) = 'array' then
      select coalesce(array_agg(elem), array[]::text[])
        into v_suggestions
        from jsonb_array_elements_text(v_bs.suggestions) as elem;
    end if;
  end if;

  v_company := coalesce(v_store -> 'company_info', v_store -> 'company', '{}'::jsonb);

  -- 1. Organisation par défaut
  select id into v_org_id from public.organizations where slug = 'default' limit 1;
  if v_org_id is null then
    v_org_settings := jsonb_strip_nulls(jsonb_build_object(
      'ai_provider', v_store -> 'ai_provider',
      'security', v_store -> 'security',
      'legacy_embed_compat', false
    ));
    insert into public.organizations (name, slug, settings)
    values (
      coalesce(nullif(trim(v_company ->> 'company_name'), ''), 'Luminae'),
      'default',
      v_org_settings
    )
    returning id into v_org_id;
  end if;

  -- 2. Marque par défaut
  select id into v_brand_id
  from public.brands
  where organization_id = v_org_id and slug = 'default'
  limit 1;

  if v_brand_id is null then
    v_brand_integrations := jsonb_strip_nulls(jsonb_build_object(
      'slack', v_store -> 'slack',
      'webhooks', v_store -> 'webhooks',
      'inbound_email', v_store -> 'inbound_email',
      'telephony', v_store -> 'telephony',
      'integrations', v_store -> 'integrations',
      'shopify', v_store -> 'shopify',
      'stripe', v_store -> 'stripe'
    ));

    insert into public.brands (
      organization_id,
      name,
      slug,
      description,
      activity,
      primary_color,
      status,
      integrations_config
    )
    values (
      v_org_id,
      coalesce(nullif(trim(v_company ->> 'company_name'), ''), 'Luminae'),
      'default',
      nullif(trim(v_company ->> 'company_description'), ''),
      nullif(trim(v_company ->> 'company_activity'), ''),
      coalesce(nullif(trim(v_bs.accent_color), ''), '#0B7A6E'),
      'active',
      v_brand_integrations
    )
    returning id into v_brand_id;
  end if;

  -- 3. Bot par défaut
  select id into v_bot_id
  from public.bots
  where organization_id = v_org_id and is_default = true
  limit 1;

  if v_bot_id is null then
    insert into public.bots (
      organization_id,
      brand_id,
      slug,
      name,
      display_name,
      status,
      is_default,
      avatar_url,
      accent_color,
      presentation,
      brand_vibe,
      system_instructions,
      welcome_message,
      fallback_message,
      offline_message,
      tone,
      reply_length,
      small_talk_enabled,
      suggestions,
      privacy_url,
      rag_threshold,
      rag_top_k,
      profiles_config,
      prechat_config,
      triggers_config,
      routing_config,
      incident_config,
      webhooks_config,
      telephony_config
    )
    values (
      v_org_id,
      v_brand_id,
      'default',
      coalesce(nullif(trim(v_bs.bot_name), ''), 'Lumi') || ' (Principal)',
      coalesce(nullif(trim(v_bs.bot_name), ''), 'Lumi'),
      'active',
      true,
      v_bs.avatar_url,
      coalesce(nullif(trim(v_bs.accent_color), ''), '#0B7A6E'),
      nullif(trim(v_company ->> 'company_description'), ''),
      nullif(trim(v_company ->> 'brand_vibe'), ''),
      nullif(trim(v_company ->> 'custom_instructions'), ''),
      coalesce(v_bs.welcome_message, 'Bonjour 👋 Posez-moi votre question.'),
      coalesce(v_bs.fallback_message, 'Je transmets votre demande à un agent.'),
      coalesce(v_bs.offline_message, 'Nos agents ne sont pas disponibles pour le moment.'),
      coalesce(v_bs.tone, 'casual'),
      coalesce(v_bs.reply_length, 'normal'),
      coalesce(v_bs.small_talk_enabled, true),
      coalesce(v_suggestions, array[]::text[]),
      v_bs.privacy_url,
      coalesce(v_bs.rag_threshold, 0.32),
      coalesce(v_bs.rag_top_k, 4),
      coalesce(v_store -> 'profiles', '{}'::jsonb),
      v_store -> 'prechat',
      v_store -> 'triggers',
      v_store -> 'routing',
      v_store -> 'incident',
      v_store -> 'webhooks',
      v_store -> 'telephony'
    )
    returning id into v_bot_id;
  end if;

  -- 4. Site par défaut dans brand_sites
  select id into v_site_id
  from public.brand_sites
  where brand_id = v_brand_id and bot_id = v_bot_id
  limit 1;

  if v_site_id is null then
    v_raw_domains := coalesce(v_store -> 'security' ->> 'allowed_domains', '');
    if length(trim(v_raw_domains)) > 0 then
      select coalesce(array_agg(trim(d)), array[]::text[])
        into v_allowed_domains
        from unnest(string_to_array(v_raw_domains, ',')) as d
        where length(trim(d)) > 0;
    end if;

    insert into public.brand_sites (
      brand_id,
      bot_id,
      name,
      domain,
      allowed_origins,
      public_key,
      is_active
    )
    values (
      v_brand_id,
      v_bot_id,
      'Site principal',
      coalesce(nullif(v_allowed_domains[1], ''), 'localhost'),
      coalesce(v_allowed_domains, array[]::text[]),
      'lum_pk_' || replace(gen_random_uuid()::text, '-', ''),
      true
    )
    returning id into v_site_id;
  end if;

  -- 5. Migration des articles existants -> scoped sur le bot par défaut
  update public.articles
     set organization_id = v_org_id
   where organization_id is null;

  insert into public.article_bots (article_id, bot_id)
  select a.id, v_bot_id
    from public.articles a
   where a.scope = 'scoped'
     and not exists (
       select 1 from public.article_bots ab where ab.article_id = a.id
     )
  on conflict do nothing;

  -- 6. Migration des workflows linéaires existants
  if jsonb_typeof(v_store -> 'workflows') = 'array' then
    for v_wf in select value from jsonb_array_elements(v_store -> 'workflows')
    loop
      v_wf_id := null;
      select id into v_wf_id
        from public.workflows
       where organization_id = v_org_id
         and legacy_id = coalesce(v_wf ->> 'id', '')
       limit 1;

      if v_wf_id is null then
        insert into public.workflows (
          organization_id,
          legacy_id,
          kind,
          name,
          description,
          enabled,
          scope,
          definition,
          execution_count,
          last_executed_at
        )
        values (
          v_org_id,
          nullif(v_wf ->> 'id', ''),
          'linear',
          coalesce(nullif(v_wf ->> 'name', ''), 'Règle automatique'),
          coalesce(v_wf ->> 'description', ''),
          coalesce((v_wf ->> 'enabled')::boolean, true),
          'scoped',
          v_wf,
          coalesce((v_wf ->> 'execution_count')::integer, 0),
          nullif(v_wf ->> 'last_executed_at', '')::timestamptz
        )
        returning id into v_wf_id;

        insert into public.workflow_bots (workflow_id, bot_id)
        values (v_wf_id, v_bot_id)
        on conflict do nothing;
      end if;
    end loop;
  end if;

  -- 7. Migration des workflows visuels existants
  if jsonb_typeof(v_store -> 'visualWorkflows') = 'array' then
    for v_wf in select value from jsonb_array_elements(v_store -> 'visualWorkflows')
    loop
      v_wf_id := null;
      select id into v_wf_id
        from public.workflows
       where organization_id = v_org_id
         and legacy_id = coalesce(v_wf ->> 'id', '')
       limit 1;

      if v_wf_id is null then
        insert into public.workflows (
          organization_id,
          legacy_id,
          kind,
          name,
          description,
          enabled,
          scope,
          definition,
          execution_count,
          last_executed_at
        )
        values (
          v_org_id,
          nullif(v_wf ->> 'id', ''),
          'visual',
          coalesce(nullif(v_wf ->> 'name', ''), 'Scénario visuel'),
          coalesce(v_wf ->> 'description', ''),
          coalesce((v_wf ->> 'enabled')::boolean, true),
          'scoped',
          v_wf,
          coalesce((v_wf ->> 'execution_count')::integer, 0),
          nullif(v_wf ->> 'last_executed_at', '')::timestamptz
        )
        returning id into v_wf_id;

        insert into public.workflow_bots (workflow_id, bot_id)
        values (v_wf_id, v_bot_id)
        on conflict do nothing;
      end if;
    end loop;
  end if;

  -- 8. Migration des demandes RGPD existantes
  if jsonb_typeof(v_store -> 'rgpd_requests') = 'array' then
    for v_rgpd in select value from jsonb_array_elements(v_store -> 'rgpd_requests')
    loop
      insert into public.rgpd_requests (
        legacy_id,
        brand_id,
        bot_id,
        visitor_id,
        visitor_name,
        conversation_id,
        source_url,
        status,
        requested_at,
        processed_at,
        processed_by
      )
      values (
        nullif(v_rgpd ->> 'id', ''),
        v_brand_id,
        v_bot_id,
        nullif(v_rgpd ->> 'visitor_id', '')::uuid,
        v_rgpd ->> 'visitor_name',
        nullif(v_rgpd ->> 'conversation_id', '')::uuid,
        v_rgpd ->> 'source_url',
        coalesce(nullif(v_rgpd ->> 'status', ''), 'pending'),
        coalesce(nullif(v_rgpd ->> 'requested_at', '')::timestamptz, now()),
        nullif(v_rgpd ->> 'processed_at', '')::timestamptz,
        v_rgpd ->> 'processed_by'
      )
      on conflict (legacy_id) do nothing;
    end loop;
  end if;

  -- 9. Rattachement de l'historique visiteurs, conversations & appels
  update public.visitors
     set brand_id = coalesce(brand_id, v_brand_id),
         bot_id = coalesce(bot_id, v_bot_id)
   where brand_id is null or bot_id is null;

  update public.conversations
     set brand_id = coalesce(brand_id, v_brand_id),
         bot_id = coalesce(bot_id, v_bot_id)
   where brand_id is null or bot_id is null;

  update public.call_logs
     set brand_id = coalesce(brand_id, v_brand_id),
         bot_id = coalesce(bot_id, v_bot_id)
   where brand_id is null or bot_id is null;
end $$;

-- 10. Unicité visiteur scopée par bot + contrainte NOT NULL
alter table public.visitors drop constraint if exists visitors_token_key;
drop index if exists public.visitors_token_key;
create unique index if not exists visitors_bot_token_unique
  on public.visitors (bot_id, token);

alter table public.visitors
  alter column brand_id set not null,
  alter column bot_id set not null;

alter table public.conversations
  alter column brand_id set not null,
  alter column bot_id set not null;
