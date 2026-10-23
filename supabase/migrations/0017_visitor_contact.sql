-- 0017 — Coordonnées visiteur dédiées + durcissement de la RPC de recherche
--
-- SEC-N5 : l'e-mail, le téléphone et la société étaient concaténés dans
-- `visitors.display_name` (« Yann (ACME · yann@… · +33…) »). Stocker des
-- données personnelles dans un champ d'affichage n'est pas de la minimisation
-- et rend le droit à l'effacement approximatif. Chaque donnée a désormais sa
-- colonne, alimentée uniquement quand le visiteur la fournit.
--
-- SEC-N2 : `match_articles_hybrid` n'avait pas reçu le revoke de la migration
-- 0010. La fonction est en SECURITY INVOKER et les tables sont en RLS deny-all,
-- donc pas de fuite, mais l'appel restait gratuit pour anon/authenticated.

alter table public.visitors
  add column if not exists email text,
  add column if not exists phone text,
  add column if not exists company text,
  add column if not exists subject text;

comment on column public.visitors.email is 'E-mail fourni volontairement dans le formulaire pré-chat (RGPD : finalité support).';
comment on column public.visitors.phone is 'Téléphone fourni volontairement dans le formulaire pré-chat.';
comment on column public.visitors.company is 'Société déclarée par le visiteur.';
comment on column public.visitors.subject is 'Objet de la demande déclaré dans le formulaire pré-chat.';

revoke execute on function public.match_articles_hybrid(vector, text, int) from public;
revoke execute on function public.match_articles_hybrid(vector, text, int) from anon;
revoke execute on function public.match_articles_hybrid(vector, text, int) from authenticated;
grant execute on function public.match_articles_hybrid(vector, text, int) to service_role;
