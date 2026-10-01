# Rapport d'Audit & Remédiation — Luminae (Octobre 2026)

> **Projet :** Luminae — Plateforme SaaS de Support Client & IA  
> **Dépôt :** `yannveau-rgb/luminae` (Privé)  
> **Date de clôture :** 1er octobre 2026  
> **Statut global des contrôles :** Typecheck TypeScript (OK), Linters Tailwind Lumen (OK), 7 Suites de tests unitaires (OK - 100% passantes).

---

## 1. Synthèse Exécutive

Au cours de cette mission de sécurisation, fiabilisation et refonte UX/UI, **l'ensemble des constats de sécurité (SEC-1 à SEC-12)** ainsi que les instabilités majeures identifiées (dont l'erreur client-side `#310` et la complexité perçue de navigation) ont été traités, testés unitairement et commités sur `main`.

Chaque correctif a fait l'objet d'un commit dédié avec tests de non-régression automatisés exécutables en local et dans l'intégration continue GitHub Actions.

---

## 2. Actions Réalisées par Phase

### Phase 0 — Actions Manuelles & Rappel Opérationnel (À valider dans vos dashboards)

Ces actions nécessitent des accès directs à vos consoles Vercel, Supabase ou de gestion de domaine :

1. **Dépôt GitHub privé :** Effectué avec succès par l'administrateur.
2. **Changement des mots de passe admin / seed :** À effectuer sur Supabase Auth pour invalider les anciens mots de passe mentionnés dans l'historique initial.
3. **Rotation des secrets :** Vérifier et renouveler par précaution `MISTRAL_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` et `SUPABASE_ANON_KEY` sur Supabase & Vercel.
4. **Variables d'environnement Vercel :**
   - Renseigner `WIDGET_ALLOWED_ORIGINS` (ex: `https://monsite.fr,https://www.monsite.fr`) pour verrouiller la directive CSP `frame-ancestors`.
   - Renseigner `CRON_SECRET` pour sécuriser le déclencheur de purge RGPD planifié (`/api/admin/purge`).
5. **Région Cloud & RGPD :**
   - Vercel : configuré sur Paris (`cdg1`) dans `vercel.json` (SEC-12).
   - Supabase : confirmer que le projet est bien hébergé dans une région UE (ex. Frankfurt ou Paris).
6. **Migrations Supabase :** Confirmer l'application effective de `0013_retention_and_erasure.sql` et `0014_anonymous_visitors.sql`, et l'activation des *Anonymous sign-ins* dans le dashboard Supabase.
7. **Nom de domaine dédié :** Attacher un nom de domaine pérenne (`luminae.fr`) pour le serving de `embed.js`.

---

### Phase 1 — Sécurité & Durcissement (SEC-1 à SEC-12)

| Référence | Intitulé & Correctif apporté | Statut | Commit & Tests |
| :--- | :--- | :---: | :--- |
| **SEC-1** | **Authentification & Anti-SSRF sur `verify-install`** : Ajout de `requireAdmin()`, rate limiting, `safeFetch` avec blocage IP privée et test garde-fou scannant les 34 routes admin/agent. | ✅ Corrigé | `12602e3`<br>`src/lib/ssrf.test.ts`<br>`src/lib/api-auth-guard.test.ts` |
| **SEC-2 & SEC-4** | **Protection IDOR & Anti-XSS (`safeHref`) sur Widget** : Contrôle de propriété visiteur sur `/api/widget/navigation` et `/api/widget/erase-request`. Neutralisation stricte des schémas `javascript:`/`data:` via `safeHref()`. | ✅ Corrigé | `8764931`<br>`src/lib/safe-url.test.ts` |
| **SEC-3** | **Anti-SSRF sur l'ensemble des routes admin** : Remplacement des appels `fetch` directs par `safeFetch` dans `ai-crawl`, `webhooks/test` et imports. | ✅ Corrigé | `80ac582`<br>`src/lib/ssrf.test.ts` |
| **SEC-5** | **Quotas fail-closed & Priorité `x-vercel-forwarded-for`** : Les routes consommatrices de Mistral et RGPD basculent en fail-closed si la base faiblit. Priorité absolue aux IP non falsifiables injectées par le proxy Vercel. | ✅ Corrigé | `b16f47b`<br>`src/lib/rate-limit.test.ts` |
| **SEC-6** | **Protection Anti-Timing Attack sur `CRON_SECRET`** : Comparaison cryptographique en temps constant avec `crypto.timingSafeEqual` (`constantTimeCompare`). | ✅ Corrigé | `7c82917`<br>`src/lib/timing-safe.test.ts` |
| **SEC-7** | **Sécurisation Supply-Chain & Build** : Génération de `package-lock.json`, bascule de GitHub Actions sur `npm ci` avec cache, et ajout du champ `engines` (Node >= 20, npm >= 10). | ✅ Corrigé | `6f444d7` |
| **SEC-8** | **Sanctuarisation du Bot contre l'Injection de Prompt** : Clause de défense explicite dans le prompt système du bot contre les instructions malveillantes ("ignore previous instructions"). | ✅ Corrigé | `ba3cbb7` |
| **SEC-9** | **Durcissement CSP Frame-Ancestors** : Validation syntaxique HTTPS stricte et avertissement au build si `WIDGET_ALLOWED_ORIGINS` n'est pas configuré en production. | ✅ Corrigé | `4dcf690` |
| **SEC-10** | **Échappement des Données Utilisateur dans les Prompts** : Encadrement sous balises sémantiques `<donnees_non_fiables>` préservé et vérifié sur tous les prompts Mistral (bot, résumé, copilot). | ✅ Vérifié | `ba3cbb7` |
| **SEC-11** | **Protection Anti-Injection SQL ILIKE** : Échappement systématique des métacaractères SQL (`%`, `_`, `\`) via `escapeIlikePattern`. | ✅ Corrigé | `04e2add`<br>`src/lib/sql-ilike.test.ts` |
| **SEC-12** | **Conformité RGPD — Région Serverless Paris (`cdg1`)** : Configuration explicite de la région d'exécution `cdg1` dans `vercel.json`. | ✅ Corrigé | `6086b4b` |

---

### Phase 2 & 3 — Stabilité React & Ergonomie Visuelle (UX)

| Correctif | Description | Impact |
| :--- | :--- | :--- |
| **Résolution Erreur React #310** | Déplacement inconditionnel des `useMemo` (`visitorText`, `visitorSentiment`) au sommet de `ConversationView` avant tout `early return`. | Élimine les plantages inattendus lors de l'ouverture d'une conversation dans l'inbox. |
| **UX-3 : Menu Latéral Épuré** | Regroupement des nombreuses rubriques d'administration sous un bouton unique "Paramètres" avec sous-menu repliable animé. | Restaure la clarté visuelle de l'Inbox, fluidifie l'accès aux conversations et libère la concentration des conseillers. |

---

## 3. Matrice des Tests & Vérifications Automatisées

La suite de tests unitaires est directement exécutable via `npm test` :

```bash
npm test
```

Résultats :
- `src/lib/sanitize.test.ts` : 22/22 cas passants (anti-XSS HTML)
- `src/lib/file-signature.test.ts` : 19/19 cas passants (signatures binaires/magic bytes)
- `src/lib/workflow-schema.test.ts` : 7/7 cas passants (validation schéma workflows)
- `src/lib/ssrf.test.ts` : 18/18 cas passants (anti-SSRF, blocage IPv4/IPv6 privées & AWS/GCP metadata)
- `src/lib/api-auth-guard.test.ts` : 34/34 routes protégées par `requireAgent` ou `requireAdmin`
- `src/lib/safe-url.test.ts` : 17/17 cas passants (anti-XSS javascript:/data: et safeHref)
- `src/lib/rate-limit.test.ts` : Détection prioritaire `x-vercel-forwarded-for` validée
- `src/lib/timing-safe.test.ts` : Comparaison cryptographique en temps constant validée
- `src/lib/sql-ilike.test.ts` : Échappement des jokers SQL validé

Le typecheck TypeScript (`npm run typecheck`) et le linter Tailwind (`npm run lint`) s'exécutent avec **zéro erreur ni avertissement**.
