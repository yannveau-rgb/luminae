# Design system — règles d'application aux écrans d'administration

Référence vivante : `src/components/admin/system-health.tsx` (écran restylé selon
ces règles). Les jetons sont définis dans `tailwind.config.ts` (en-tête du fichier).

## 1. Ce qu'on ne touche JAMAIS

- La logique : états, effets, appels `fetch`, gestionnaires `on…`, calculs,
  conditions, props, exports, noms de composants.
- Les attributs d'accessibilité existants (`aria-*`, `role`, `htmlFor`, `id`,
  `title` informatifs) : on peut en ajouter, jamais en retirer.
- Les textes métier et les données ; seuls les emojis utilisés comme
  ICÔNES d'interface sont remplacés (un emoji dans une donnée ou un exemple de
  message reste).
- Les fichiers partagés : `ui.tsx`, `icons.tsx`, `admin/parts.tsx`,
  `tailwind.config.ts`, `globals.css`. S'il manque une icône ou une primitive,
  on le SIGNALE dans le rapport au lieu de l'ajouter.

## 2. Typographie

| Ancien | Nouveau |
|---|---|
| `text-[8px]` … `text-[10.5px]`, `text-[11px]` | `text-2xs` |
| `text-[11.5px]`, `text-[12px]`, `text-xs` | `text-xs` |
| `text-[12.5px]` … `text-[13.5px]` | `text-ui` |
| `text-[14px]` … `text-[15px]`, `text-sm` | `text-sm` |
| titres de section (`font-display text-base/lg font-bold`) | `text-sm font-semibold text-ink` |
| grands chiffres | `font-display text-metric font-semibold tabular-nums` |

- `font-bold` → `font-semibold` (titres) ou `font-medium` (libellés, boutons).
- `uppercase tracking-wider` seulement pour les surtitres en `text-2xs text-ink-500`.
- `font-display` (Space Grotesk) uniquement pour les grands chiffres.

## 3. Couleurs (palette Lumen uniquement)

- Interdit : toute couleur Tailwind par défaut (`emerald`, `amber`, `indigo`,
  `violet`, `blue`, `green`, `red`, `yellow`, `gray`, `slate`, `purple`,
  `pink`, `orange`, `teal`, `cyan`, `sky`, `rose`…) et tout hexadécimal en dur.
  - succès / vert → `lagoon` ; avertissement / jaune / ambre → `sun` ;
    erreur / rouge → `coral` ; info / bleu / cyan → `aurora` ; gris → `mist`/`ink`.
- Texte : `text-ink` (principal), `text-ink-600`/`700` (secondaire),
  `text-ink-500` (tertiaire, méta). Couleurs d'accent en texte : tons **600/700**
  seulement (`lagoon-700`, `sun-700`, `coral-600`, `aurora-600`).
- Jamais `text-mist-*` ni `text-ink-400` pour du texte lisible sur fond clair
  (`ink-400` toléré pour les icônes décoratives).
- Pas de dégradés décoratifs (`bg-gradient-to-*`) sauf existant fonctionnel.

## 4. Surfaces

- Carte : composant `Card` (ou `rounded-xl border border-mist-300/70 bg-white shadow-card`).
- Encadré secondaire dans une carte : `rounded-lg border border-mist-200 bg-mist-50`.
- Rayons : `rounded-lg` (contrôles, encadrés), `rounded-xl` (cartes),
  `rounded-2xl` (modales seulement). Pas de `rounded-3xl`.
- Ombres : `shadow-card` (cartes), `shadow-pop` (menus), `shadow-panel`
  (modales). Pas de `shadow-md/lg/xl/2xl`, `shadow-glow*` sur des cartes.
- Bloc d'état coloré : `border-{lagoon-200/80|sun-300/60|coral-300/70} bg-{lagoon-50|sun-50|coral-50}`.

## 5. Boutons

- Action standard → `<Button>` de `@/components/ui` :
  `variant="primary"` (action principale, une par zone), `"secondary"`
  (actions courantes), `"ghost"` (actions discrètes, barres d'outils),
  `"danger"` / `"dangerGhost"` (suppression) ; `size="sm"` dans les cartes et
  barres, `"md"` par défaut. Icône à gauche : `<Icon name="…" className="h-3.5 w-3.5" />`.
- Garder un `<button>` brut seulement pour : ligne de liste cliquable, onglet,
  bascule, puce de filtre, bouton-icône (préférer `IconButton` de `ui.tsx`).
  Dans ce cas : `rounded-lg`, `transition-colors`, survol `hover:bg-mist-100`,
  pas de `active:scale-*`, pas de `shadow-*` hors `shadow-card`.
- Toujours `type="button"` hors formulaires.

## 6. Icônes

- `Icon` de `@/components/icons`. Noms disponibles : overview, inbox, routing,
  team, clock, calendar, agent, knowledge, canned, workflow, test, code,
  prechat, megaphone, integrations, webhooks, stats, shield, health, search,
  chevron-right, chevron-down, plus, external, menu, close, check, alert, copy,
  refresh, trash, edit, arrow-left, arrow-right, logout, panel-collapse, play,
  sparkles, info, bell, lock, mic, paperclip, send, user, globe, monitor, star,
  more, filter, trend-up, trend-down, phone, panel-right, pointer.
- Tailles : `h-4 w-4` (défaut), `h-3.5 w-3.5` (dans un bouton `sm` ou un
  badge), `h-5 w-5` (état vide).
- Emoji d'interface → icône la plus proche ; si aucune ne convient,
  supprimer l'emoji (le libellé suffit) et le signaler.

## 7. Composants à privilégier

`Badge` (tons `neutral/success/warning/danger/info/ai`, `dot`) pour tout
statut ; `Notice` (`ok/error/warn/info`) pour les messages ; `EmptyState`
pour les listes vides ; `Skeleton*` pour les chargements ; `Field`, `Input`,
`Textarea`, `Select`, `Switch` pour les formulaires ; `Tabs` pour un sélecteur
segmenté ; `Modal` pour une boîte de dialogue simple (n'en changer une
existante que si c'est sans risque).

## 8. Libellés

Honnêtes : ne pas annoncer « IA » pour un calcul par mots-clés, ni un chiffre,
un délai ou une garantie que le code ne mesure pas. Si un libellé existant est
trompeur, le SIGNALER (ne pas changer la logique).
