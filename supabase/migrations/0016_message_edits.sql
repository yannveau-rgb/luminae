-- 0016 — Édition et suppression de messages d'agent (traçabilité)
--
-- Ajoute à `public.messages` :
--   · `edited_at`  — horodatage de la dernière édition (mention « modifié ») ;
--   · `deleted_at` — suppression logique (soft delete) ;
--   · `deleted_by` — agent auteur de la suppression.
--
-- Motivation : l'édition et la suppression d'un message d'agent sont des
-- opérations opaques pour le visiteur. Un effacement physique ne laissait
-- AUCUNE trace — impossible de savoir qui avait retiré quoi, ni de le rétablir.
--
-- Le soft delete répond à cette exigence sans dupliquer les données personnelles
-- (contrairement à une table d'audit qui recopierait le contenu) : la ligne
-- reste en base, simplement écartée des listes par un filtre `deleted_at is
-- null`. La purge de conservation et le droit à l'effacement continuent de la
-- supprimer définitivement, en cascade avec la conversation.
--
-- PRÉREQUIS : cette migration DOIT être appliquée avant de déployer le code.
-- Les lectures de messages (widget, boîte de réception, contexte IA,
-- statistiques) filtrent sur `deleted_at` ; sans la colonne, elles échouent.
-- À passer via le SQL Editor du dashboard (comme 0010-0015) ou `npm run db:push`.

alter table public.messages
  add column if not exists edited_at timestamptz,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.agents(id) on delete set null;

-- Accélère la lecture des messages visibles (fil principal), qui écarte
-- désormais systématiquement les lignes supprimées.
create index if not exists messages_conversation_active_idx
  on public.messages (conversation_id, created_at)
  where deleted_at is null;
