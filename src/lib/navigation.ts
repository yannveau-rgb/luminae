import type { IconName } from '@/components/icons';

/**
 * Source de vérité unique de la navigation du back-office (10 entrées limpides, zéro doublon).
 * Toutes les anciennes clés d'URL (`/admin?tab=routing`, `hours`, `webhooks`, `agent-test`, etc.)
 * restent résolues proprement via `LEGACY_TAB_ALIASES`.
 */

export type AdminTabKey =
  | 'overview'
  | 'brands'
  | 'bot'
  | 'kb'
  | 'workflows'
  | 'canned'
  | 'contacts'
  | 'install'
  | 'integrations'
  | 'team'
  | 'stats'
  | 'security'
  // Anciennes clés encore acceptées en deep-link (redirigées vers les hubs unifiés)
  | 'agent-test'
  | 'prechat'
  | 'triggers'
  | 'webhooks'
  | 'routing'
  | 'hours'
  | 'absences'
  | 'health';

/** Clé de navigation : onglet d'administration, ou route dédiée des conversations. */
export type NavKey = AdminTabKey | 'inbox' | 'guide';

export interface NavItem {
  key: NavKey;
  label: string;
  /** Affiché en sous-titre de page : à quoi sert cet écran. */
  description: string;
  icon: IconName;
  /** Lien de route dédiée (sinon `/admin?tab=…`). */
  href?: string;
}

/** Pages larges (split-screen Studio, listes, graphiques, hubs à onglets). */
export const WIDE_TABS = new Set<NavKey>([
  'overview',
  'inbox',
  'brands',
  'bot',
  'kb',
  'integrations',
  'install',
  'stats',
  'team',
  'contacts',
  'workflows',
  'agent-test',
  'health'
]);

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'support',
    label: 'Support client',
    items: [
      {
        key: 'inbox',
        label: 'Conversations',
        description: 'Toutes les conversations en cours, en attente et résolues.',
        icon: 'inbox',
        href: '/inbox'
      },
      {
        key: 'contacts',
        label: 'Contacts CRM',
        description: 'Annuaire complet des correspondants, profils, notes permanentes et historique des tickets.',
        icon: 'user'
      },
      {
        key: 'canned',
        label: 'Réponses rapides',
        description: 'Modèles de réponses enregistrés que les conseillers insèrent en un clic.',
        icon: 'canned'
      },
      {
        key: 'team',
        label: 'Équipe & Disponibilité',
        description: 'Conseillers, horaires d’ouverture, absences et règles de routage.',
        icon: 'team'
      }
    ]
  },
  {
    id: 'agent',
    label: 'Marques & Assistants',
    items: [
      {
        key: 'brands',
        label: 'Marques & Sites',
        description: 'Gérer vos marques, domaines autorisés, clés d’intégration et assistants associés.',
        icon: 'globe'
      },
      {
        key: 'kb',
        label: 'Connaissances',
        description: 'Que sait le bot ? Articles, collections, grille Collections × Bots, import et Coach IA.',
        icon: 'knowledge'
      },
      {
        key: 'workflows',
        label: 'Parcours',
        description: 'Que fait-il, et quand ? Liste unique de règles « Quand → Alors », scénarios, proactifs et horaires.',
        icon: 'workflow'
      },
      {
        key: 'bot',
        label: 'Assistant',
        description: 'Qui est-il ? Identité, ton, consignes générales, moteur IA, collections abonnées et banc de test.',
        icon: 'agent'
      }
    ]
  },
  {
    id: 'channels',
    label: 'Widget & Connexions',
    items: [
      {
        key: 'install',
        label: 'Widget & Installation',
        description: 'Script à intégrer, identification pré-chat et messages proactifs.',
        icon: 'code'
      },
      {
        key: 'integrations',
        label: 'Intégrations & Hotline',
        description: 'Connecteur hotline téléphonique, Slack/Discord et Webhooks API.',
        icon: 'integrations'
      }
    ]
  },
  {
    id: 'analytics',
    label: 'Pilotage & Conformité',
    items: [
      {
        key: 'stats',
        label: 'Statistiques & Appels',
        description: 'Volumes chat, résolution IA, top causes et suivi de votre hotline téléphonique.',
        icon: 'stats'
      },
      {
        key: 'security',
        label: 'Sécurité & RGPD',
        description: 'Domaines autorisés, rétention des données et registre droit à l’oubli.',
        icon: 'shield'
      },
      {
        key: 'guide',
        label: 'Guide & Nouveautés',
        description: 'Mode d’emploi complet de Luminae et journal des mises à jour.',
        icon: 'knowledge',
        href: '/guide'
      }
    ]
  }
];

export const OVERVIEW: NavItem = {
  key: 'overview',
  label: 'Vue d’ensemble',
  description: 'L’état du support en un coup d’œil : activité en direct, mode incident et santé système.',
  icon: 'overview'
};

/** Tous les onglets affichés dans la navigation, dans l'ordre d'affichage. */
export const ADMIN_TABS: NavItem[] = [OVERVIEW, ...NAV_GROUPS.flatMap((g) => g.items)];

/** Anciennes clés conservées pour ne pas casser les liens déjà partagés ou boutons internes. */
export const LEGACY_TAB_ALIASES: Record<string, AdminTabKey> = {
  telephony: 'integrations',
  webhooks: 'integrations',
  view: 'overview',
  health: 'overview',
  routing: 'team',
  hours: 'team',
  absences: 'team',
  prechat: 'install',
  triggers: 'install',
  'agent-test': 'bot'
};

export function resolveTab(raw: string | null | undefined): AdminTabKey | null {
  if (!raw) return null;
  const key = LEGACY_TAB_ALIASES[raw] ?? raw;
  return ADMIN_TABS.some((t) => t.key === key) ? (key as AdminTabKey) : null;
}

export function tabMeta(key: AdminTabKey): NavItem {
  const resolved = LEGACY_TAB_ALIASES[key] ?? key;
  return ADMIN_TABS.find((t) => t.key === resolved) ?? OVERVIEW;
}

export function groupOf(key: NavKey): NavGroup | null {
  const resolved = key === 'inbox' || key === 'guide' ? key : (LEGACY_TAB_ALIASES[key] ?? key);
  return NAV_GROUPS.find((g) => g.items.some((i) => i.key === resolved)) ?? null;
}

export function hrefForTab(key: NavKey): string {
  const resolved = key === 'inbox' || key === 'guide' ? key : (LEGACY_TAB_ALIASES[key] ?? key);
  const item = NAV_GROUPS.flatMap((g) => g.items).find((t) => t.key === resolved);
  return item?.href ?? `/admin?tab=${resolved}`;
}
