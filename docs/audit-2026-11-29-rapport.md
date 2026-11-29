# Audit complet — Luminae (29 novembre 2026)

> **Nature :** audit indépendant de l'ensemble du dépôt : structure, sécurité, conformité RGPD, qualité.
> **Méthode :** lecture statique du code (53+ routes API, `src/lib`, 22 migrations SQL, configuration Next/Tailwind/Vercel), recoupement avec les deux audits précédents (`audit-2026-10-rapport.md`, `audit-2026-10-23-verification.md`).
> **Limite :** typecheck/tests/build non exécutés depuis cet environnement (à lancer en local : `npm run typecheck && npm test`). Les fichiers `.env` ne sont pas lisibles par l'outil d'audit : les variables Vercel/Supabase restent à vérifier dans les dashboards.

---

## 1. Synthèse

**Le projet est en très bonne santé.** Tous les constats de sécurité des audits d'octobre (SEC-1 à SEC-12, SEC-N1 à SEC-N5) ont été corrigés et vérifiés dans le code. Un seul nouveau constat notable (fail-open sur la page d'aide publique), plus deux points opérationnels qui restent ouverts.

| Volet | Verdict |
|---|---|
| Sécurité applicative (auth, SSRF, XSS, CSRF, quotas, RLS) | ✅ Solide, durci depuis octobre |
| Conformité RGPD (rétention, purge, minimisation, UE) | ✅ Conforme, durci par 0022 |
| Corrections des constats d'octobre | ✅ 17/17 vérifiés corrigés |
| Nouveaux constats | ⚠️ 1 moyen (AUD-1), 2 opérationnels (AUD-2/3) |
| Qualité / tests | ✅ 12 suites sans runner externe, garde dynamique des routes |

---

## 2. Vérification des constats d'octobre — tous corrigés

| Constat | Correctif trouvé dans le code | Statut |
|---|---|---|
| SEC-N1 (crawl IA sans `asData`) | `ai-crawl/route.ts:88` : texte encadré par `asData()` + consigne anti-instruction ; `autoSave` supprimé (réponse `saved: false`, plus d'insertion directe en base) | ✅ |
| SEC-N2 (`match_articles_hybrid` sans revoke) | `0017_visitor_contact.sql:24-27` : revoke PUBLIC/anon/authenticated + grant service_role ; idem pour `match_articles_scoped` dans 0020 | ✅ |
| SEC-N3 (webhook sortant sans signature) | `advanced-settings/route.ts:124` : secret ≥ 16 caractères exigé pour activer un webhook | ✅ |
| SEC-N4 (`auth/sync` actif en permanence) | `auth/sync/route.ts:27` : route morte sauf `AUTH_SYNC_ENABLED=true` | ✅ |
| SEC-N5 (identify, e-mail dans `display_name`) | Colonnes dédiées depuis 0017, `display_name` = prénom uniquement | ✅ |
| XSS (`dangerouslySetInnerHTML`) | 2 occurrences restantes, toutes sur `sanitizeHtml(content_html)` (widget + inbox) | ✅ |
| Quotas widget | `WIDGET_RULES` étendu (seaux dédiés `cobrowseSync`, dictée, etc.), fail-closed, IP via `x-vercel-forwarded-for` | ✅ |
| RLS / Realtime / search_path / definer | Présents et complétés par 0018, 0020 (RAG scopé par audiences), 0022 (durcissement RGPD) | ✅ |

---

## 3. Nouveaux constats

### AUD-1 — Page d'aide publique : fail-open sur le filtre d'audience (risque moyen)

`src/app/aide/page.tsx:25-31` — si la requête principale (articles filtrés par `overlaps('audiences', ['all','visiteur'])`) échoue, le **fallback recharge les articles sans aucun filtre d'audience** via `supabaseAdmin` (service role, RLS contourné). En cas d'erreur SQL transitoire, des articles internes (audience `agent` uniquement) peuvent donc s'afficher sur la page publique du centre d'aide.

*Correctif :* dans le fallback, conserver le filtre `.overlaps('audiences', ['all','visiteur'])` (la cause d'erreur la plus probable est la colonne absente en base, auquel cas la page doit dégrader proprement vers une liste vide, pas vers tout afficher).

### AUD-2 — `WIDGET_ALLOWED_ORIGINS` toujours non vérifiable (opérationnel, P0 côté déploiement)

`next.config.mjs:37` — sans la variable, `frame-ancestors 'self' *` : le widget reste intégrable par n'importe quel site. Le comportement est documenté et assumé, mais c'est le seul point qui referme une vraie faille et il dépend d'une variable Vercel impossible à vérifier depuis ce dépôt. **Confirmer qu'elle est renseignée en production.**

### AUD-3 — Hygiène Git (faible)

`git` n'est pas exécutable depuis cet environnement : état du working tree (fichiers non commités) non vérifié. Les derniers commits portent sur les workflows IA et le Studio Lumi (~27-28 nov.). Vérifier en local `git status` avant le prochain push : `.next/` et `tsconfig.tsbuildinfo` sont bien ignorés par `.gitignore`.

---

## 4. Points conformes notables (état actuel)

- **En-têtes** : CSP différenciée widget/back-office, HSTS 2 ans + preload, nosniff, XFO DENY hors widget, `poweredByHeader: false`.
- **Secrets** : aucun en dur dans `src/` ; `.gitignore` couvre `.env*` et `HANDOVER.md`.
- **Garde d'auth dynamique** : `api-auth-guard.test.ts` scanne le filesystem, couvre automatiquement les nouvelles routes.
- **Tests** : 12 suites, zéro dépendance de runner (Node ≥ 22 `--experimental-strip-types`), `engines` correct.
- **RGPD** : région `cdg1` (Paris) dans `vercel.json`, purge quotidienne par CRON_SECRET, registre d'effacement, audiences KB par article (0020), durcissement 0022.
- **Chaîne d'approvisionnement** : `package-lock.json` présent, `npm ci` en CI, dépendances minimales (Next 16, Supabase, React 18 uniquement).

---

## 5. Actions recommandées (par priorité)

1. **P1 — Corriger AUD-1** : rétablir le filtre d'audiences dans le fallback de la page d'aide (quelques lignes).
2. **P0 déploiement — Confirmer AUD-2** : `WIDGET_ALLOWED_ORIGINS` renseignée sur Vercel en production (sinon le widget est intégrable partout).
3. **P2 — Vérification locale** : `npm run typecheck && npm test && npm run lint` après le correctif AUD-1, puis commit.
4. **P3 — Rotation des secrets** : si ce n'est pas déjà fait depuis l'audit d'octobre (mot de passe admin/seed présent dans l'historique git), le faire une fois pour toutes.
