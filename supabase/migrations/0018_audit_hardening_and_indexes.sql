-- 0018_audit_hardening_and_indexes.sql
-- Correctifs issus de l'audit complet (novembre 2026) :
-- 1. Suppression de la policy INSERT visiteur sur realtime.messages (co-browsing passe
--    désormais exclusivement par /api/widget/cobrowse avec assainissement RGPD serveur,
--    empêchant tout événement forgé sur conv:{id}).
-- 2. Suppression de l'index HNSW dupliqué sur public.articles(embedding).
-- 3. Création des index manquants sur clés étrangères et dates (statistiques & pièces jointes).

-- 1) Sécurité Realtime : le visiteur ne lit que son canal, il n'émet plus directement
drop policy if exists "visiteur emet sur sa conversation" on realtime.messages;

-- 2) Suppression de l'index HNSW redondant (articles_embedding_hnsw_idx conservé)
drop index if exists public.articles_embedding_idx;

-- 3) Index de performance et clés étrangères
create index if not exists attachments_message_id_idx
  on public.attachments (message_id);

create index if not exists conversations_created_at_idx
  on public.conversations (created_at desc);

create index if not exists conversations_escalated_at_idx
  on public.conversations (escalated_at desc)
  where escalated_at is not null;

create index if not exists conversations_assigned_agent_id_idx
  on public.conversations (assigned_agent_id)
  where assigned_agent_id is not null;

create index if not exists messages_sender_created_at_idx
  on public.messages (sender, created_at desc)
  where deleted_at is null;

create index if not exists message_feedback_created_at_idx
  on public.message_feedback (created_at desc);

create index if not exists agent_absences_agent_range_idx
  on public.agent_absences (agent_id, starts_at, ends_at);

create index if not exists notifications_conversation_id_idx
  on public.notifications (conversation_id);
