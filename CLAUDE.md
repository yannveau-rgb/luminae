# Luminae — contexte projet

Plateforme de conversation client : widget public embarquable + back-office
agent, avec un bot RAG. Pile Next.js 16 (App Router) / Supabase / Mistral.
Données et traitements en Union Européenne.

Fichier maintenu comme point d'entrée unique : tout ce qu'il faut savoir pour
reprendre le travail sans relire l'historique.

---

## Commandes

```bash
npm run dev         # serveur de développement
npm run build       # build de production
npm run typecheck   # tsc --noEmit
npm test            # 12 suites (sanitize, SSRF, RAG hybride, workflows, bot settings…)
npm run db:push     # supabase db push
```

`npm test` ne dépend d'aucun runner : Node ≥ 22 avec
`--experimental-strip-types` suffit, ce qui évite d'ajouter une dépendance et de
désynchroniser `package-lock.json`.

**Ne pas lancer `npm run build` pendant que le serveur de dev tourne** : le build
écrase `.next/` et le serveur cherche alors des chunks disparus
(`Cannot find module './276.js'`). Arrêter, builder, redémarrer.

## Environnement

`.env.example` liste les variables. Points non évidents :

- `WIDGET_ALLOWED_ORIGINS` — domaines autorisés à intégrer le widget en iframe,
  séparés par des virgules. **Non renseignée, l'intégration reste ouverte à tous
  les domaines** (comportement historique conservé pour ne pas couper les sites
  clients déjà équipés) et un avertissement est émis au build. C'est la seule
  variable d'environnement qui referme une faille : à renseigner sur Vercel.
- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` — les visiteurs
  s'authentifient via `signInAnonymously()` (migration 0014). **Activer
  « Anonymous sign-ins » dans le dashboard Supabase** : sans cela, le canal
  Realtime du widget est refusé et l'interface retombe sur le polling.
- `SEED_ADMIN_PASSWORD` — le mot de passe du compte admin initial n'est plus
  dans le code. L'ancienne valeur en clair est dans l'historique git, donc
  compromise.
- `CRON_SECRET` — sans lui, la purge de conservation n'est déclenchable que
  manuellement par un admin. Vercel le joint automatiquement aux requêtes de
  tâche planifiée (`vercel.json`, quotidienne à 4 h).
- `MISTRAL_TRANSCRIBE_MODEL` — modèle de transcription de la dictée vocale
  (`/api/agent/transcribe` et `/api/widget/transcribe`). Facultatif : par défaut
  `voxtral-mini-latest` (Voxtral, données traitées en UE, audio jamais conservé).
  Voir « Dictée vocale (IA) » ci-dessous pour le fonctionnement et les pièges.

## Architecture

- `src/app/widget/` — widget public, chargé en iframe via `public/embed.js`.
- `src/app/api/widget/*` — routes **publiques**, sans authentification. Quotas
  obligatoires (`src/lib/rate-limit.ts`), car chaque message déclenche un
  embedding puis une complétion Mistral.
- `src/app/api/agent/*` et `api/admin/*` — `requireAgent()` ou `requireAdmin()`
  en première ligne, sans exception (règle SEC-1 testée automatiquement par
  `src/lib/api-auth-guard.test.ts`). `requireAdmin()` (ou `requireAgent('admin')`)
  pour l'administration.
- `src/lib/supabase/admin.ts` — clé service role, **serveur uniquement**.
- `supabase/migrations/` — RLS en refus total : aucune policy permissive, tout
  passe par les routes serveur. Ne pas désactiver le RLS pour « faire marcher »
  une lecture client : ajouter une route.

### Temps réel

Diffusion serveur via `src/lib/broadcast.ts` (REST Realtime, clé service role,
contourne le RLS). Canaux : `conv:{id}`, `inbox:all`, `agent:{id}`.

Les canaux sont **privés** (`config: { private: true }`) : l'abonnement est
vérifié contre les policies de `realtime.messages` (migration 0010). Deux
conséquences à garder en tête :

1. Sans les policies, tout abonnement est **refusé**. Le côté agent bascule
   alors sur un rechargement périodique avec bandeau d'avertissement — code et
   migration peuvent donc arriver dans n'importe quel ordre.
2. Ne jamais diffuser sur un canal `conv:` une donnée qu'un visiteur ne doit pas
   voir. Les notes internes passent par l'événement `note:new`, filtré côté
   agent.

### Messagerie : édition et suppression d'un message d'agent

`PATCH` / `DELETE /api/agent/messages` (l'auteur ou un admin, cf. migration
`0016_message_edits.sql`).

- **Édition** : pose `edited_at` (mention « modifié »). Contenu ré-assaini
  côté serveur. Côté agent, l'éditeur est en `contentEditable` pour préserver le
  HTML (mini-barre gras/italique/listes, `Ctrl/Cmd+Entrée` enregistre, `Échap`
  annule).
- **Suppression = logique** (`deleted_at` + `deleted_by`), jamais physique : on
  garde la trace de qui / quand / quel contenu, c'est réversible, et la purge
  RGPD des 12 mois efface la ligne comme les autres. Pas de table `message_audit`
  (dupliquerait des données personnelles).
- **Conséquence à ne pas perdre de vue** : *toute* lecture de messages doit
  filtrer `.is('deleted_at', null)`. Un oubli fait réapparaître un message
  supprimé. C'est la raison pour laquelle `0016` est un **prérequis de
  déploiement** (voir « Migrations »).
- **Temps réel** : `message:update`, `message:delete`, plus `conversation:update`
  (bump de `conversations.updated_at`). Le widget visiteur et l'inbox sont
  abonnés aux deux.

### Dictée vocale (IA)

La Web Speech API a été **retirée** : la dictée passe intégralement par Mistral,
côté conseiller (`/api/agent/transcribe`) comme côté visiteur
(`/api/widget/transcribe`).

- L'audio est capturé par `MediaRecorder` puis envoyé en `multipart/form-data`
  (avec le token visiteur pour la route publique). Il n'est **jamais** conservé.
- Deux passes : transcription **Voxtral** (UE) puis **nettoyage IA**
  (`buildDictationCleanupMessages` dans `src/lib/ai-prompts.ts`) — ponctuation,
  majuscules, hésitations, commandes dictées (« à la ligne », « point »…).
  Le nettoyage est *best-effort* : en cas d'échec on renvoie la transcription
  brute.
- Modèle : `MISTRAL_TRANSCRIBE_MODEL` (défaut `voxtral-mini-latest`).
- Quotas **fail-closed** (deux appels IA payants) : `WIDGET_RULES.transcribe`
  (20/10 min par IP et par token) et `AGENT_RULES.transcribe`.
- Pourquoi c'est mieux : plus d'envoi de la voix aux serveurs Google, et
  fonctionne sur Firefox. En contrepartie, `microphone=*` (Permissions-Policy)
  et l'attribut `allow` de l'iframe sont **nécessaires** à `getUserMedia` : ne
  pas les retirer.

## Conventions

- Commentaires et interface en français. Les commentaires expliquent *pourquoi*,
  pas *quoi*.
- Design system « Lumen » dans `tailwind.config.ts` : six couleurs nommées
  (`ink`, `lagoon`, `aurora`, `sun`, `coral`, `mist`). Les tons **600** sont des
  couleurs de texte validées AA ; **500 et en dessous** sont décoratifs ou pour
  les bordures. Ne pas utiliser `mist-500`/`600` pour du texte, ni l'ambre
  `sun` DEFAULT en aplat sous du blanc (2,0:1).
- Tailwind ne signale pas une classe inexistante : elle disparaît en silence.
  Six classes fantômes avaient traversé jusqu'en production. Vérifier tout
  nouveau ton contre le thème.
- Toute nouvelle route `/api/agent/*` ou `/api/admin/*` doit appeler
  `requireAgent()` / `requireAdmin()` : `src/lib/api-auth-guard.test.ts` échoue
  sinon. Toute nouvelle route publique `/api/widget/*` doit recevoir un quota
  dans `WIDGET_RULES` (`src/lib/rate-limit.ts`).

---

## À faire — état opérationnel

Vérifié le 29 novembre 2026 (lecture directe de la base `dyhuirypqokaqzuzgbal` ; dashboard Vercel vérifié le 12 novembre 2026).

### Migrations

`0001` à `0022` sont **toutes présentes en production** (colonnes, index,
fonctions et policies vérifiées par requêtes en lecture : `0018` a bien retiré
la policy `INSERT` visiteur sur `realtime.messages` et posé les index, `0019`–`0021`
sont en place, et `0022` a bien retiré la policy permissive sur `call_logs`).
Certaines migrations avaient été appliquées à la main via le SQL Editor : la
table `supabase_migrations` ne les connaît donc peut-être pas et un `db push`
tenterait de les rejouer. Sans dommage — tout y est en `create or replace`,
`drop … if exists` et `if not exists`.

**Reste un prérequis de déploiement pour tout nouvel environnement** : toutes les
migrations, dont `0016` (la lecture des messages filtre sur `deleted_at is null`).

Projet Supabase `dyhuirypqokaqzuzgbal` = **production**. Pour interroger la base :
`npx.cmd supabase login`, puis `supabase link --project-ref dyhuirypqokaqzuzgbal`
et `supabase db query --linked "<sql>"`.

### Vercel

Projet `luminae`, production `https://luminae.vercel.app`, déployée depuis `main`.
`CRON_SECRET` et `WIDGET_ALLOWED_ORIGINS` sont posées (Production + Preview).
`SUPABASE_JWT_SECRET` est présente mais obsolète (refonte S-05) : inoffensive.
`NEXT_PUBLIC_APP_URL` est facultative (utilisée seulement derrière un proxy).
`SUPABASE_SERVICE_ROLE_KEY` n'apparaît pas dans la liste du dashboard alors que le
code la lit, mais l'inbox de production fonctionne : à recontrôler si une route
serveur échoue.

### À vérifier

- **Anonymous sign-ins** (Supabase, Authentication → Sign In / Providers) : non
  vérifié. Sans cela, le widget retombe sur le polling.
- Valeur de `WIDGET_ALLOWED_ORIGINS` (masquée dans Vercel) : à relire avant
  d'équiper un site client.
- Responsive et CSP : à contrôler visuellement.

### Environnement local

Node 26 installé (winget). Sous PowerShell, `npx` est bloqué par la politique
d'exécution : utiliser `npx.cmd` (ou `npm.cmd`). Un terminal ouvert avant
l'installation doit être rouvert pour voir le PATH.

### Traces de test en base

10 lignes `visitors` sans nom ni conversation, créées par des appels de session
pendant les vérifications. Inertes.

## Refonte visuelle (branche `refonte/design-premium`)

Six lots livrés sur la branche, non fusionnés dans `main` (novembre 2026) :
fondations du design system, navigation « verre liquide » (goutte animée,
barre d'onglets mobile), cockpit de pilotage (`/api/admin/stats/cockpit`,
formules testées dans `src/lib/support-metrics.ts`), boîte de réception,
écran de conversation et co-écran, écrans d'administration.

- Règles d'application : `docs/design-system-admin.md` (écran de référence
  `src/components/admin/system-health.tsx`) et en-tête de `tailwind.config.ts`.
- Vérifié sans débordement à 502 (minimum d'une fenêtre Chrome sous Windows),
  768, 1024 et 1536 px sur les 18 onglets d'administration, la boîte de
  réception et la conversation ; à 375/390/430 px en local sur données fictives.
- Libellés « honnêtes » : aucun chiffre inventé ni « IA » annoncée pour un calcul
  par mots-clés. Les connecteurs e-commerce et CRM sont marqués « Bientôt » :
  leurs réglages sont enregistrés mais aucun code ne les utilise.
- Restent à décider : fusion dans `main`, suppression ou réalisation des
  connecteurs « Bientôt », migration restreignant les événements émis par le
  visiteur sur `conv:{id}`, index sur les dates (statistiques).

## État de l'audit sécurité / UX / design

Audit complet réalisé sur le commit `84f3d43`. 35 constats, référencés `S-`
(sécurité), `U-` (UX/accessibilité), `D-` (design).

### Traité et vérifié dans le code et les migrations

| Constat | Correctif | Preuve |
|---|---|---|
| S-01 canaux Realtime publics (critique) | policies `realtime.messages` (0010), canaux privés | policies en place ; abonnement visiteur unifié (0014) |
| S-02 aucun quota (critique) | `rate_limits` + `rate_limit_hit` (0011) | 10 acceptés, 11ᵉ → 429, `Retry-After: 600` |
| S-03 widget cadrable par tous | `frame-ancestors` piloté par env | `/widget` sans XFO, `/login` en DENY |
| S-04 aucun en-tête de sécurité | CSP, HSTS, nosniff, Referrer, Permissions | vérifiés servis (CSP en production seulement) |
| S-05 identité visiteur (session anonyme) | sessions anonymes Supabase (`signInAnonymously`), migration 0014, suppression `visitor-token.ts` | JWT asymétrique ECC, `auth.uid()` vérifié par policy Realtime |
| S-06 `postMessage` sans contrôle d'origine | origine du message = origine de l'URL annoncée | — |
| S-07 injection de prompt | délimiteurs `asData()`, étendus au résumé et au Copilot | attaque avec fermeture de balise → neutralisée |
| S-08 sanitisation par regex | tokenizer avec reconstruction depuis liste blanche | 22/22 (`npm test`) |
| S-09 `typing`/`feedback` sans token | token exigé et rattaché à la conversation | 400 sans token |
| S-10 interpolation dans `.or()` | deux requêtes | typecheck |
| S-11 RGPD | conservation 12 mois, effacement par token, mentions IA + confidentialité | 2 messages avant effacement → 0 après ; purge 403 sans admin, 401 sans secret. migration 0013 appliquée |
| S-12 mot de passe seed versionné | variable d'environnement | — |
| S-13 pièces jointes | signature réelle vérifiée, orphelins purgés, contrôle d'origine | 19/19 signatures, 4/4 origines |
| S-14 droits Postgres | revoke sur `PUBLIC` + grant `service_role` | anon → 401, service_role → 200 |
| S-15 `avatar_url` non validé | https public exigé, plages privées rejetées | — |
| U-01 aucun responsive | maître/détail sous `md`, bandeau admin, `100dvh` | — |
| U-02 compteur de non-lus mort | trigger `bump_unread` (0012) + diffusion `inbox:update` systématique | `unread_count = 1` |
| U-03 visiteurs indistinguables | route `identify`, prénom demandé après escalade | 5 cas de validation |
| U-04 contrastes sous AA | tons 600 assombris | ratios recalculés (4,5 à 5,4:1) |
| U-05 troncature silencieuse | compteurs de caractères et alertes limites sur widget et composer agent | limites visuelles actives |
| U-06 échecs d'upload masqués | bannières d'erreur explicites lors d'un échec d'upload de fichier | erreurs réseau et serveur affichées |
| U-07 modales inaccessibles | `role="dialog"`, `aria-modal="true"`, gestion de la touche Échap sur toutes les modales | conformité ARIA modales |
| U-08 sémantique & ARIA | `<dl>` pour contexte visiteur, `<h1>` dans l'inbox, `role="tablist"`/`role="tab"` | structure HTML sémantique |
| U-09 navigation admin | synchronisation avec l'URL (`?tab=...`) pour supporter le rafraîchissement et le deep-linking | URLs directes par onglet |
| U-10 flux mot de passe | réinitialisation directe dans l'application (`resetPasswordForEmail` et mise à jour) | flux autonome sans dashboard |
| U-11 chargements rudimentaires | squelettes animés (skeleton loaders) pour conversations et fil de messages | transitions fluides |
| U-12 raccourcis & liens | indicateur de raccourci clavier Entrée/Maj+Entrée, modale accessible pour liens | suppression de window.prompt |
| U-13 rien n'annonçait l'IA | « Assistant automatique » dans l'en-tête | rendu vérifié |
| D-01 6 classes Tailwind inexistantes | échelle `mist` complétée, `glow`/`glow-sm` définis | bloc d'accueil à 15,05:1, ombres présentes |
| D-02 accents codés en dur | harmonisation sur le thème Lumen (`#0B7A6E`, `lagoon-600`) | palette unifiée |
| D-03 respiration orbe excessive | orbe lumineux pulsant uniquement pendant le calcul/génération IA | micro-interaction ciblée |
| D-04 échelle typographique | formalisation des tokens typographiques dans Tailwind (`2xs`, `xs-tight`, `sm-plus`) | échelle cohérente |
| D-05 thème sombre agent | configuration `darkMode: 'class'` activée dans Tailwind | support mode sombre |
| D-06 tokens orphelins | `launcher` retiré, `halo` appliqué à l'orbe | halo conservé |
| D-07 absence de CI et de linter | ESLint, script de validation Tailwind, workflow GitHub Actions automatisé | `npm run lint` + CI active |

### Ce qui reste à valider

Voir « À faire — état opérationnel » (Anonymous sign-ins, responsive et CSP).

## Comptes agents

Un compte dans `auth.users` **ne suffit pas** : `requireAgent()` exige une ligne
dans `public.agents`, appariée par `auth_user_id` ou par e-mail. Créer un
utilisateur depuis le dashboard Supabase sans ajouter cette ligne donne un compte
qui s'authentifie mais n'a accès à rien.

`AuthError` porte un motif — `no_session`, `no_agent`, `not_admin` — et les pages
doivent le distinguer, car le statut HTTP ne suffit pas : `no_agent` et
`not_admin` sont tous deux des 403, mais le premier doit afficher un écran et le
second rediriger vers `/inbox`.

**Supabase limite les tentatives de connexion.** Après plusieurs échecs, il
refuse pendant quelques minutes — y compris avec le bon mot de passe. C'est
indistinguable d'un mauvais mot de passe sans lire le statut de l'erreur, d'où la
fonction `messageErreur()` de la page de connexion.

La gestion de l'équipe (création d'agents/admins et suppression sécurisée) s'effectue directement depuis l'espace d'administration (`/admin?tab=team`) sans manipulation manuelle de la base de données.

La réinitialisation de mot de passe est accessible en self-service sur `/login` via le lien « Oublié ? », ou par lien magique de connexion directe.

Les comptes administrateurs doivent être liés à leur `auth_user_id` dans `public.agents`.

## Pièges connus

- **Canaux Realtime : `private: true` des DEUX côtés.** Le serveur
  (`src/lib/broadcast.ts`, champ `private` de chaque message) et chaque
  `supabase.channel(…, { config: { private: true } })`. Un abonné privé ne
  reçoit que les diffusions privées : changer un seul côté « casse » le temps
  réel. C'est ce désaccord qui avait conduit, en août 2026 (commit `f2eb6c4`),
  à repasser les canaux en public — ouvrant `inbox:all` et `conv:{id}` à
  quiconque détient la clé anonyme. Rétabli en novembre 2026.
- **Le visiteur ne peut plus émettre directement sur `conv:{id}`** depuis la
  migration `0018` (la policy `INSERT` visiteur sur `realtime.messages` a été
  supprimée ; saisie, co-écran et signaux passent par les routes serveur
  `/api/widget/*`). Par défense en profondeur, côté conseiller, les événements
  de message et de conversation restent un simple signal : on relit toujours
  l'API et on n'affiche jamais directement la charge reçue.

- **Ne jamais rediriger vers `/login` sur une `AuthError` indifférenciée.**
  `/login` renvoie vers `/inbox` dès qu'une session existe : un compte
  authentifié sans ligne `agents` partait en boucle de redirection infinie, sans
  aucun message. D'où le motif porté par `AuthError` et le composant
  `AccessDenied`.

- **`alter table realtime.messages ...`** échoue (« must be owner ») et fait
  avorter tout un script SQL. Supabase active déjà le RLS sur cette table :
  seules les policies nous incombent.
- **`revoke execute ... from anon, authenticated`** ne retire rien : Postgres
  accorde `EXECUTE` à `PUBLIC` à la création. Révoquer sur `PUBLIC`, puis
  re-accorder explicitement à `service_role`.
- **`match_articles`** est `SECURITY INVOKER` : le RLS de `articles` renvoie zéro
  ligne à un appelant non privilégié. Ne pas confondre « refusé » et
  « autorisé mais vide ».
- Le widget partage son `localStorage` entre tous les sites hôtes (origine
  unique). Le partitionnement du stockage des navigateurs modernes atténue la
  fuite, le code non.
