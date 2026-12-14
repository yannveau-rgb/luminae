import type { Config } from 'tailwindcss';

/**
 * LUMINAE — Système de design « Lumen »
 * --------------------------------------
 * Palette (6 couleurs nommées) :
 *  - ink    : bleu pétrole profond (texte, surfaces sombres du back-office)
 *  - lagoon : teal primaire (actions, présence, bulles du bot)
 *  - aurora : cyan lumineux (accents secondaires, halo signature)
 *  - sun    : ambre chaleureux (notes internes, états « en attente »)
 *  - coral  : corail (erreurs, feedback négatif, escalade)
 *  - mist   : gris-bleu glacé (fonds, bordures)
 *
 * Typographie : Space Grotesk (affichage, avec parcimonie) + Inter (texte courant).
 * Élément signature : le « halo » — orbe lumineux du bot, respiration douce,
 * apparition des messages en élévation légère.
 *
 * Règles du back-office (refonte « premium ») — à respecter pour que l'interface
 * reste un système et non un assemblage :
 *  - Surfaces : fond de page `mist-100`, cartes `bg-white` + `border-mist-300/70`
 *    + `shadow-card`. Menus et popovers : `shadow-pop`. Modales : `shadow-panel`.
 *  - Rayons : contrôles (boutons, champs, badges) `rounded-lg` ; cartes
 *    `rounded-xl` ; modales et tiroirs `rounded-2xl`. Rien d'autre.
 *  - Texte : échelle `text-2xs` (11) · `text-xs` (12) · `text-ui` (13, défaut de
 *    l'interface) · `text-sm` (14) · `text-title` (20, titres de page) ·
 *    `text-metric` (28, chiffres clés). Pas de `text-[NNpx]` dans le nouveau code.
 *  - Accent : `lagoon-600` pour l'action principale, l'état actif et la donnée
 *    clé — rare, donc efficace. `sun` signale (note interne, attente), `coral`
 *    alerte. `ink` structure.
 *  - Mouvement : 150-250 ms, courbe `ease-out-soft`. Jamais d'animation infinie
 *    hors indicateur d'activité réelle (saisie, génération IA).
 *
 * Direction « verre liquide » (goutte d'eau) — où et pourquoi :
 *  - Le contenu reste lumineux et OPAQUE (cartes, listes, bulles) : les
 *    contrastes AA ont été validés sur blanc, et un flou sur chaque ligne de
 *    liste coûte cher au rendu.
 *  - Le verre (`.liquid-glass`, `.liquid-glass-ink`, globals.css) est réservé
 *    aux couches qui FLOTTENT au-dessus du contenu : barre d'onglets mobile,
 *    en-têtes collants, tiroir, menus, modales. Ailleurs, `backdrop-filter` ne
 *    floute rien et ne fait que ralentir.
 *  - La navigation bleu nuit porte l'élément liquide : goutte active qui glisse
 *    avec un ressort (`LiquidIndicator`), liseré spéculaire, halo `aurora`.
 *  - Teintes liquides : `lagoon` et `aurora` uniquement, jamais d'arc-en-ciel.
 *  - Le fond de page `.caustic-canvas` ajoute une lumière d'eau très diffuse,
 *    jamais derrière du texte au-delà de 10 % d'opacité.
 *
 * Les couleurs d'accent du widget PUBLIC sont surchargées à la volée via
 * l'administration (bot_settings.accent_color) — jamais dupliquées ici.
 */
const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      spacing: {
        88: '22rem'
      },
      backdropBlur: {
        xs: '2px'
      },
      fontSize: {
        /** Libellés en capitales, méta-données denses. */
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],
        /** Taille par défaut de l'interface (listes, champs, boutons). */
        ui: ['0.8125rem', { lineHeight: '1.25rem' }],
        /** Titre de page. */
        title: ['1.25rem', { lineHeight: '1.75rem', letterSpacing: '-0.015em' }],
        /** Chiffre clé d'une carte KPI. */
        metric: ['1.75rem', { lineHeight: '2rem', letterSpacing: '-0.025em' }]
      },
      transitionTimingFunction: {
        'out-soft': 'cubic-bezier(0.2, 0.8, 0.25, 1)',
        spring: 'cubic-bezier(0.3, 1.45, 0.5, 1)',
        return: 'cubic-bezier(0.2, 0.9, 0.34, 1.16)'
      },
      colors: {
        ink: {
          DEFAULT: '#0F2233',
          950: '#081624',
          900: '#0C1B2A',
          800: '#13293D',
          700: '#1D3A53',
          600: '#2C4E6C',
          500: '#46688A',
          // 400 porte les horodatages, les placeholders et les libellés d'aide,
          // c'est-à-dire du texte. L'ancien #6E8DAB plafonnait à 3,5:1 sur
          // blanc ; celui-ci atteint 4,7:1.
          400: '#5A7794',
          // 300 est réservé aux SURFACES SOMBRES (navigation admin, connexion),
          // où il donne 8:1. Sur blanc il tombe à 2,2:1 — ne pas l'y employer.
          300: '#9FB4C8'
        },
        lagoon: {
          DEFAULT: '#0E8C7D',
          700: '#0A6E62',
          600: '#0B7A6E',
          500: '#0E8C7D',
          400: '#17A593',
          300: '#5BC4B5',
          200: '#A5DED4',
          100: '#D7F0EB',
          50: '#EDF8F5'
        },
        aurora: {
          DEFAULT: '#2FC6D4',
          // 600 est le ton de PREMIER PLAN (texte du badge « Bot »). L'ancien
          // #1BA3B1 ne donnait que 2,7:1 sur aurora-100 ; celui-ci atteint
          // 4,5:1, le seuil WCAG AA. Pour un aplat décoratif, utiliser 500.
          600: '#0F7A86',
          500: '#2FC6D4',
          400: '#5EDAE5',
          300: '#9BE9F0',
          100: '#DDF7FA'
        },
        sun: {
          DEFAULT: '#F2A63B',
          /** État survolé de sun-600 en aplat (texte blanc : 7,7:1). */
          700: '#7A4700',
          // Idem : #D98A1F ne donnait que 2,4:1 sur sun-100 et 2,8:1 sur blanc.
          // #9A5B00 monte à 4,6:1 et 5,4:1, et reste lisible en aplat sous du
          // texte blanc (5,4:1) — ce que l'ambre DEFAULT ne permet pas (2,0:1).
          600: '#9A5B00',
          500: '#F2A63B',
          300: '#F8C87E',
          100: '#FCEBD1',
          50: '#FEF7EA'
        },
        coral: {
          DEFAULT: '#E25C4A',
          /** État survolé de coral-600 en aplat (texte blanc : 6,8:1). */
          700: '#A93623',
          600: '#C7452F',
          500: '#E25C4A',
          300: '#F0A294',
          100: '#FBE3DE',
          50: '#FDF2F0'
        },
        mist: {
          DEFAULT: '#E8EFF3',
          // Échelle glacée-marine pensée pour créer une hiérarchie nette
          // à 4 profondeurs : toile/colonnes (100), plateaux (200),
          // bordures (300/400), puis cartes blanches posées dessus.
          50: '#F2F6F8',
          100: '#E8EFF3',
          200: '#DCE6EC',
          300: '#C6D5DF',
          400: '#A9BCCB',
          // 500 et 600 sont des tons de BORDURE et d'icône : trop clairs pour
          // du texte sur blanc (2,5:1 et 3,7:1). Pour du texte, voir `ink`.
          500: '#8BA2B5',
          600: '#6B8498'
        }
      },
      fontFamily: {
        display: ['"Space Grotesk Variable"', '"Space Grotesk"', 'system-ui', 'sans-serif'],
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif']
      },
      boxShadow: {
        panel: '0 12px 40px -8px rgba(8, 22, 36, 0.22), 0 2px 8px rgba(8, 22, 36, 0.08)',
        bubble: '0 2px 4px rgba(8, 22, 36, 0.07), 0 8px 22px -8px rgba(8, 22, 36, 0.14)',
        /** Carte posée : détachement franc de la surface de fond. */
        card: '0 1px 2px rgba(8, 22, 36, 0.06), 0 4px 12px -4px rgba(8, 22, 36, 0.09)',
        /** Menu, popover, liste déroulante. */
        pop: '0 10px 28px -8px rgba(8, 22, 36, 0.18), 0 2px 6px rgba(8, 22, 36, 0.06)',
        'glow-sm': '0 4px 16px -4px rgba(14, 140, 125, 0.34), 0 1px 3px rgba(8, 22, 36, 0.08)',
        glow: '0 14px 40px -12px rgba(47, 198, 212, 0.40), 0 2px 10px rgba(8, 22, 36, 0.14)',
        halo: '0 0 0 6px rgba(47, 198, 212, 0.12), 0 0 24px rgba(47, 198, 212, 0.35)',
        'card-hover': '0 12px 32px -4px rgba(8, 22, 36, 0.12), 0 4px 12px rgba(8, 22, 36, 0.06)',
        'card-dark': '0 16px 40px -8px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.08)'
      },
      keyframes: {
        'msg-in': {
          '0%': { opacity: '0', transform: 'translateY(10px) scale(0.985)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' }
        },
        'halo-breathe': {
          '0%, 100%': { boxShadow: '0 0 0 0 rgba(47, 198, 212, 0.35), 0 0 18px rgba(47,198,212,0.30)' },
          '50%': { boxShadow: '0 0 0 9px rgba(47, 198, 212, 0.08), 0 0 26px rgba(47,198,212,0.45)' }
        },
        'dot-pulse': {
          '0%, 80%, 100%': { transform: 'scale(0.6)', opacity: '0.4' },
          '40%': { transform: 'scale(1)', opacity: '1' }
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' }
        },
        'slide-up': {
          '0%': { opacity: '0', transform: 'translateY(16px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        },
        'slide-left': {
          '0%': { opacity: '0', transform: 'translateX(16px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' }
        },
        'scale-in': {
          '0%': { opacity: '0', transform: 'scale(0.95)' },
          '100%': { opacity: '1', transform: 'scale(1)' }
        },
        'chart-reveal': {
          '0%': { transform: 'scaleX(0)' },
          '100%': { transform: 'scaleX(1)' }
        },
        'pop-in': {
          '0%': { opacity: '0', transform: 'translateY(-4px) scale(0.98)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' }
        }
      },
      animation: {
        'msg-in': 'msg-in 0.28s cubic-bezier(0.2, 0.8, 0.25, 1) both',
        'halo-breathe': 'halo-breathe 3.2s ease-in-out infinite',
        'dot-pulse': 'dot-pulse 1.2s ease-in-out infinite',
        'fade-in': 'fade-in 0.2s ease-out both',
        'slide-up': 'slide-up 0.3s cubic-bezier(0.2, 0.8, 0.25, 1) both',
        'slide-left': 'slide-left 0.25s cubic-bezier(0.2, 0.8, 0.25, 1) both',
        'scale-in': 'scale-in 0.2s cubic-bezier(0.2, 0.8, 0.25, 1) both',
        'pop-in': 'pop-in 0.16s cubic-bezier(0.2, 0.8, 0.25, 1) both',
        'chart-reveal': 'chart-reveal 0.7s cubic-bezier(0.2, 0.8, 0.25, 1) both'
      }
    }
  },
  plugins: []
};

export default config;
