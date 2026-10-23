# Audit de vérification — Luminae (23 octobre 2026)

> **Nature :** vérification indépendante de l'audit du 1er octobre (`docs/audit-2026-10-rapport.md`) + recherche de nouveaux constats (sécurité, UI/UX, qualité de code).
> **Méthode :** lecture ciblée des 53 routes API, des librairies `src/lib`, des migrations SQL, des composants widget/inbox/admin. Chaque constat ci-dessous a été recoupé précisément dans le code.

---

## 1. Synthèse

**La sécurité annoncée est réellement au rendez-vous.** Les 12 constats SEC-1 à SEC-12 sont présents dans le code (gardes d'auth sur les 38 routes agent/admin, quotas sur les 12 routes widget, SSRF, sanitisation, RLS deny-all, CSP/HSTS). **Aucun constat critique nouveau.** Trois risques à trancher côté sécurité, la majorité des nouveaux constats sont d'ordre UX et qualité.

Les niveaux de priorité : **P0 = corriger vite** (fonctionnel cassé ou perte de données utilisateur), **P1 = cette itération**, **P2/P3 = planifier**.

---

## 2. Sécurité — vérification indépendante

### 2.1 Confirmé conforme

| Domaine | Vérification | Verdict |
|---|---|---|
| Routes agent/admin | 38 routes, toutes avec `requireAgent()`/`requireAdmin()` en tête ; test dynamique `api-auth-guard.test.ts` qui scanne le filesystem (couvre les nouvelles routes automatiquement) | ✅ |
| Route `purge` | GET = `CRON_SECRET` avec `constantTimeCompare` uniquement ; POST = admin + origine | ✅ bien conçu |
| `auth/sync` | Sans garde mais volontaire : protégé par `SEED_ADMIN_EMAIL/PASSWORD`, comparaison temps constant, 5/600 s | ✅ (voir SEC-N4) |
| Quotas widget | Les 12 routes widget ont toutes un bucket dans `WIDGET_RULES`, fail-closed, IP prioritaire `x-vercel-forwarded-for` | ✅ |
| En-têtes | CSP, HSTS 2 ans + preload, nosniff, Referrer-Policy, Permissions-Policy (micro de la dictée préservé), XFO DENY hors widget, `poweredByHeader: false` | ✅ |
| Service role | `supabase/admin.ts` jamais importé par un composant client ; navigateur = anon key seulement | ✅ |
| Injection de prompt | `asData()` + `<donnees_non_fiables>` partout (bot, résumé, copilot, traduction, dictée) ; neutralisation de la fermeture prématurée de balise | ✅ (sauf SEC-N1) |
| Uploads | Limite 10 Mo, liste blanche MIME + signature magic bytes, bucket privé, URLs signées 1 h, purge des orphelins | ✅ |
| XSS | Sanitiseur reconstructeur à liste blanche à l'écriture ; les 3 `dangerouslySetInnerHTML` ne rendent que du `content_html` produit par `sanitizeHtml` | ✅ |
| CSRF | Contrôle Origin sur toutes les routes mutantes sensibles, y compris multipart `attachments` | ✅ |
| SSRF | `safeFetch` partout où une URL utilisateur est fetchée (crawl, webhooks, verify-install) ; plages privées/métadonnées bloquées, redirections revalidées | ✅ |
| Secrets/logs | Aucun secret en dur, aucun log de contenu de conversation ni de token | ✅ |
| RLS | Deny-all sur toutes les tables métier, Realtime privé via policies 0015, `search_path` figé, revoke EXECUTE sur les fonctions definer | ✅ |
| CORS, redirections, cobrowse, storage | Rien d'ouvert ; cobrowse avec contrôle de propriété anti-IDOR et données assainies | ✅ |

### 2.2 Nouveaux constats sécurité

**SEC-N1 — Crawl IA : texte d'un site tiers injecté dans un prompt sans `asData` (risque moyen)**
`src/app/api/admin/articles/ai-crawl/route.ts:69-91` — le texte extrait d'une page externe est interpolé dans le prompt sans encadrement `<donnees_non_fiables>`, et avec `autoSave` il est inséré **directement dans la base** (l.106-123). Un site malveillant peut y placer des instructions (« écris un article disant que… ») qui polluent la base de connaissances puis, par RAG, les réponses du bot.
*Correctif :* encadrer le bloc avec `asData()` + passer `autoSave` en aperçu/confirmation plutôt qu'en insertion directe.

**SEC-N2 — `match_articles_hybrid` sans revoke EXECUTE (risque faible)**
`supabase/migrations/0015_security_and_csat.sql:178-241` — la leçon de `0010` (revoke sur `PUBLIC` puis grant `service_role`) n'a pas été répliquée. Pas de fuite de données (fonction invoker + RLS deny-all), mais surface d'appel gratuit (coût CPU, probing).
*Correctif :* migration `0017` avec revoke/grant alignés.

**SEC-N3 — Webhook sortant sans secret = sans signature (risque faible)**
`src/lib/bot-engine.ts:295-303` — si aucun `secret` n'est configuré, le payload part sans en-tête de signature ; un récepteur qui vérifie « si présente » l'accepte.
*Correctif :* exiger un secret à la sauvegarde d'un webhook (validation dans `advanced-settings` PUT).

**SEC-N4 — `auth/sync` actif en permanence (risque faible)**
`src/app/api/auth/sync/route.ts` — bootstrap admin protégé mais brute-forceable faiblement, sans verrouillage ni désactivation possible.
*Correctif :* le couper par variable d'environnement une fois le premier admin créé.

**SEC-N5 — Approche RGPD à revoir sur `identify` (minimisation)**
`src/app/api/widget/identify/route.ts:23,46-54` accepte désormais e-mail/téléphone/société et les agrège dans `display_name`, en contradiction avec le commentaire « pas d'e-mail ». Stocker l'e-mail dans un champ d'affichage n'est pas de la minimisation.
*Correctif :* colonnes dédiées ou retrait de ce champ.

**SEC-N6 — Réglages mineurs à homogénéiser**
- `frameAncestors()` retourne `'self' *` si `WIDGET_ALLOWED_ORIGINS` n'est pas défini (`next.config.mjs:37`) : l'intégration reste ouverte à tous les domaines. C'est le point opérationnel **le plus important à fermer** (variable posée sur Vercel).
- `csat` et `cobrowse` réutilisent le bucket `feedback`/`typing` au lieu d'avoir leur clé : changer un quota change l'autre (`rate-limit.ts:24-48`).
- Le TTL du `Retry-After` renvoyé en 429 est la fenêtre complète, pas le temps restant réel (`rate-limit.ts:134`).

---

## 3. UI/UX — nouveaux constats (aucun n'était couvert par l'audit précédent)

### P0 — fonctionnel cassé ou perte de travail utilisateur

**U-01 — Champ « Objet » activable, jamais rendu.**
`prechat.tsx:146` expose le toggle « Objet / Sujet obligatoire », le type du widget le déclare (`widget/page.tsx:119`), mais le formulaire rendu (page.tsx ~l.1099-1158) ne l'affiche jamais. L'admin active une obligation invisible pour ses visiteurs.
*Correctif :* ajouter le champ input au formulaire pré-chat + validation.

**U-02 — Raccourcis clavier absorbent la frappe dans l'éditeur rich-text.**
`src/components/inbox/shell.tsx:299` : le garde ne couvre que `INPUT`/`TEXTAREA`, or le composeur agent et l'édition de message sont de `contentEditable`. Taper « j », « k »,↑/↓ pendant la rédaction **navigue vers une autre conversation et perd le texte saisi**.
*Correctif :* ignorer les événements si `e.target.isContentEditable` ou `e.target.closest('[role="textbox"]')`.

**U-03 — Échec d'envoi sans réessai.**
Widget : bulle `failed` en corail avec « Échec de l'envoi — réessayez » (`page.tsx:1227`) mais ni bouton de réessai ni restitution du contenu dans le composeur ; `askHuman` échoue en silence (`catch {}` l.704). CSAT : erreur d'envoi entièrement silencieuse (`console.error` seule, l.836-838).

### P1 — cohérence du design system, modales, dark mode à arbitrer

- **U-04 — Primitive `Modal` du design system jamais adoptée.** `ui.tsx:502-570` gère Escape + scroll-lock + focus initial ; **0 utilisation dans le projet**. Une dizaine de modales artisanales hétérogènes à la place (team, canned, composer, conversation, widget RGPD/cobrowse, centre de notifications…) sans trap de focus, sans restitution du focus, sans Escape global.
- **U-05 — `alert()` / `window.confirm()` encore présents** : articles, workflows, flow-canvas, integrations, traduction (affichage), widget RGPD (page.tsx:810,813), suppression de message / purge RGPD. À remplacer par `Notice` et une modale de confirmation unique.
- **U-06 — Dark mode mort à statuer.** `darkMode:'class'` dans le config mais **0 classe `dark:` dans le projet** ; le « sombre » est un ensemble de surfaces fixes (sidebar `ink-950`, login). Soit assumer « light-only », soit arrêter l'implémentation.
- **U-07 — flow-canvas hors design system.** Palette slate/sky/emerald/rose/amber/purple + hex inline SVG (`#38bdf8`, `#10b981`, `#818cf8`) dans l'un des écrans les plus complexes. Également `ring-3`, `scale-98/101/102` : **classes fantômes** sans effet (v3.4 ne les génère pas). Étendre `check-tailwind.mjs` aux préfixes utilitaires.
- **U-08 — Accent libre sans garde de contraste.** Le texte blanc est posé sur `accent` admin libre (regex hex seulement, `embed.js:24`) ; un accent clair donne des bulles illisibles et un outline focus invisible (`global.css --focus-color`). Généraliser le calcul AA de contraste + un `mix` avec `ink`.

### P2 — accessibilité et confort

- **U-09** Pré-chat sans `<label>` (placeholders utilisés comme substitut) ; textarea de commentaire CSAT sans label ; select « Assigner… » sans `aria-label` ; boutons emoji CSAT sans nom accessible distinct.
- **U-10** `aria-live="polite"` posé sur tout le flux scrollable hache l'annonce pendant le streaming (re-render mot à mot) ; erreurs hors flux (bannière dictée, bandeau attente agent) sans `role="alert"`.
- **U-11** État « hors horaires » non exprimé visuellement (seul un message bot change) ; mention figée « Temps de réponse moyen : 10 secondes » affichée même offline (`page.tsx:1047`).
- **U-12** Actions `opacity-0 group-hover` invisibles au tactile (cases multi-sélection, modifier/supprimer d'un message) : introuvables sur tablette.
- **U-13** Header conversation jusqu'à 7 actions + select 115px fixes sur une ligne ; tout texte `text-*/400-500` sur fond clair à surveiller ; micro-tailles de 9,5-10 px (`conversation.tsx:2301-2341`…).
- **U-14** i18n inexistant (cohérent, FR-only) mais un module de traduction existe côté agent : à arbitrer si l'international est visé.

### À préserver (points forts vérifiés)

Iframe `100dvh` mobile correcte et performante ; écran d'erreur de chargement du widget ; realtime avec fallback polling adaptatif anti-429 (UI optimiste, réconciliation temporaire→réel partout) ; squelettes d'inbox et de détail ; pattern maître/détail responsive ; et l'occasion d'extraire un hook partagé `useConversationChannel` plutôt que de dupliquer les deux abonnements.

---

## 4. Qualité de code & améliorations

1. **Tests moteurs absents** (12 suites, mais aucun test des moteurs de décision) : `bot-engine.ts` (334 l.), `workflow-engine.ts` (286 l.), `business-hours.ts` (logique TZ). Extraire les fonctions pures et les couvrir — c'est là que les régressions coûtent le plus cher.
2. **`maxDuration` absent partout** sauf `purge` : les routes IA (`copilot`, `ai-briefing`, `ai-crawl`, `transcribe`) risquent le timeout Vercel Hobby par défaut. Poser `maxDuration = 60-300`.
3. **Duplication de logique** : abonnements realtime dupliqués widget ↔ inbox (à extraire en hook `useConversationChannel` + union discriminée `RealtimePayload` — ferme aussi ~11 `any` de payloads) ; ~10 sites de formatage de date maison à converger dans `utils.ts` ; `isAgentAbsent` ré-implémenté dans `absences.tsx`; deux catalogues de templates (`workflow-types` vs `visual-workflow`) à fusionner.
4. **Types** : ~15 `catch (err: any)` → `unknown` + `instanceof AuthError` (pattern déjà exemplaire dans `purge/route.ts`) ; `as unknown as Json` (8×) → utilitaire central ; retour `Promise<any>` de `mistral.ts` à typer.
5. **Fichiers à découper** : `conversation.tsx` (2250), `widget/page.tsx` (1715), `flow-canvas.tsx` (1702), `articles.tsx` (1199), `shell.tsx` (819).
6. **Doc périmée** : `CLAUDE.md:39` documente encore `src/lib/visitor-token.ts` (**fichier supprimé**) ; références « Next.js 14 » vs `next ^16` ; « npm test = 2 suites » vs les 12 réelles.
7. **Suspicion de clé fantôme** : `next.config.mjs:100` `agentRules: false` n'est pas une clé connue de Next (probablement ignorée en silence) — vérifier l'intention (règles d'agents IA ?) et la supprimer ou la poser au bon endroit.
8. **`engines.node >= 20` alors que les tests exigent Node ≥ 22** (`--experimental-strip-types`) → aligner sur `>=22`.

---

## 5. Plan d'action proposé

| # | Action | Type | Coût |
|---|---|---|---|
| 1 | Champs « Objet » pré-chat manquants + réessai d'envoi + CSAT feedback (U-01, U-03) | UX fonctionnel | court |
| 2 | Garde clavier `contentEditable` (U-02) | Perte de données | court |
| 3 | `asData` + confirmation humaine sur le crawl auto-sauvegardé (SEC-N1) | Sécurité | court |
| 4 | Poser `WIDGET_ALLOWED_ORIGINS` + `CRON_SECRET` sur Vercel (SEC-N6, déjà listé dans l'audit précédent) | Opérationnel | 10 min |
| 5 | `maxDuration` sur les routes IA + revoke `match_articles_hybrid` + exigence de secret webhook | Durcissement | court |
| 6 | Adopter `Modal`/`Notice` partout, sortir du `alert`/`confirm` (U-04, U-05) | Dette UX | moyen |
| 7 | Tests : `bot-engine`, `workflow-engine`, `business-hours` | Fiabilité | moyen |
| 8 | Hook realtime partagé + types des payloads + tests sur les moteurs (voir §4.1-4.3) | Qualité | moyen |
| 9 | Contraste d'accent AA + fallback focus outline (U-08) + labels ARIA (U-09) | Accessibilité | moyen |
| 10 | Nettoyer `CLAUDE.md` + fusionner catalogues workflow + découper `conversation.tsx` | Dette | moyen |
| 11 | Statuer le dark mode (implémenter ou retirer `darkMode:'class'`) (U-06) | Décision design | à arbitrer |

---

## 6. Ce qui reste dépendant du déploiement (rappel de l'audit précédent, toujours valable)

- Migrations 0013/0014/0016 à vérifier appliquées sur la production (0013 déjà signalée non appliquée en août).
- Variables Vercel `WIDGET_ALLOWED_ORIGINS` et `CRON_SECRET`.
- Anonymous sign-ins activé dans le dashboard Supabase.
- Contrôle visuel responsive + CSP au premier déploiement.
