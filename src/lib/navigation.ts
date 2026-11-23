import type { IconName } from '@/components/icons';

/**
 * Source de vérité unique de la navigation du back-office.
 *
 * Les clés sont celles des URL existantes (`/admin?tab=…`) : aucun lien profond
 * n'est cassé. Seul l'ordre et le regroupement changent, pour suivre les
 * tâches réelles (support, agent IA, canaux, analyses, paramètres) plutôt qu'une
 * liste plate de 15 entrées.
 */

export type AdminTabKey =
  | 'overview'
  | 'bot'
  | 'kb'
  | 'canned'
  | 'workflows'
  | 'agent-test'
  | 'install'
  | 'prechat'
  | 'triggers'
  | 'integrations'
  | 'webhooks'
  | 'routing'
  | 'hours'
  | 'absences'
  | 'team'
  | 'stats'
  | 'security'
  | 'health';

/** Clé de navigation : onglet d'administration, ou route dédiée des conversations. */
export type NavKey = AdminTabKey | 'inbox';

export interface NavItem {
  key: NavKey;
  label: string;
  /** Affiché en sous-titre de page : à quoi sert cet écran. */
  description: string;
  icon: IconName;
  /** Lien de route dédiée (sinon `/admin?tab=…`). */
  href?: string;
}

/** Pages denses (listes, graphiques) : largeur de lecture plus grande. */
export const WIDE_TABS = new Set<NavKey>([
  'overview',
  'inbox',
  'kb',
  'workflows',
  'agent-test',
  'integrations',
  'stats',
  'health',
  'team'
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
        key: 'routing',
        label: 'Routage & escalade',
        description: 'Comment les conversations sont attribuées, et dans quels cas elles passent à un conseiller.',
        icon: 'routing'
      },
      {
        key: 'team',
        label: 'Équipe & conseillers',
        description: 'Conseillers, rôles et accès au back-office.',
        icon: 'team'
      },
      {
        key: 'hours',
        label: 'Horaires & disponibilité',
        description: 'Horaires d’ouverture qui déterminent quand l’équipe est disponible.',
        icon: 'clock'
      },
      {
        key: 'absences',
        label: 'Absences',
        description: 'Périodes pendant lesquelles un conseiller ne reçoit pas de conversation.',
        icon: 'calendar'
      }
    ]
  },
  {
    id: 'agent',
    label: 'Agent IA',
    items: [
      {
        key: 'bot',
        label: 'Identité & comportement',
        description: 'Nom, ton, règles de réponse et messages de votre assistant.',
        icon: 'agent'
      },
      {
        key: 'kb',
        label: 'Base de connaissances',
        description: 'Articles utilisés par l’agent pour répondre, et leur état d’indexation.',
        icon: 'knowledge'
      },
      {
        key: 'canned',
        label: 'Réponses rapides',
        description: 'Réponses enregistrées que les conseillers réutilisent en un clic.',
        icon: 'canned'
      },
      {
        key: 'workflows',
        label: 'Workflows & automatisations',
        description: 'Règles déclenchées par un événement, avec conditions et actions.',
        icon: 'workflow'
      },
      {
        key: 'agent-test',
        label: 'Tester l’agent',
        description: 'Posez une question à votre agent et vérifiez sa réponse et les sources utilisées.',
        icon: 'test'
      }
    ]
  },
  {
    id: 'channels',
    label: 'Canaux & intégrations',
    items: [
      {
        key: 'install',
        label: 'Widget & installation',
        description: 'Script à intégrer sur votre site et vérification de l’installation.',
        icon: 'code'
      },
      {
        key: 'prechat',
        label: 'Formulaire de pré-chat',
        description: 'Informations demandées au visiteur avant le début de la conversation.',
        icon: 'prechat'
      },
      {
        key: 'triggers',
        label: 'Messages proactifs',
        description: 'Messages affichés automatiquement selon le comportement du visiteur.',
        icon: 'megaphone'
      },
      {
        key: 'integrations',
        label: 'Intégrations',
        description: 'Connexions aux outils externes : téléphonie (Quicktalk), Slack/Discord et webhooks.',
        icon: 'integrations'
      },
      {
        key: 'webhooks',
        label: 'Webhooks & API',
        description: 'Notifications sortantes vers vos systèmes et test de livraison.',
        icon: 'webhooks'
      }
    ]
  },
  {
    id: 'analytics',
    label: 'Analyses',
    items: [
      {
        key: 'stats',
        label: 'Statistiques',
        description: 'Volumes, résolution par l’agent et intentions de contact.',
        icon: 'stats'
      }
    ]
  },
  {
    id: 'settings',
    label: 'Paramètres',
    items: [
      {
        key: 'security',
        label: 'Sécurité & RGPD',
        description: 'Conservation des données, effacement et contrôle d’accès.',
        icon: 'shield'
      },
      {
        key: 'health',
        label: 'Santé du système',
        description: 'Sondes réelles sur la base de données, l’IA, le stockage et la sécurité.',
        icon: 'health'
      }
    ]
  }
];

export const OVERVIEW: NavItem = {
  key: 'overview',
  label: 'Vue d’ensemble',
  description: 'L’état du support en un coup d’œil : ce qui fonctionne et ce qui demande une action.',
  icon: 'overview'
};

/** Tous les onglets adressables, dans l'ordre d'affichage. */
export const ADMIN_TABS: NavItem[] = [OVERVIEW, ...NAV_GROUPS.flatMap((g) => g.items)];

/** Anciennes clés conservées pour ne pas casser les liens déjà partagés. */
export const LEGACY_TAB_ALIASES: Record<string, AdminTabKey> = {
  telephony: 'integrations',
  view: 'overview'
};

export function resolveTab(raw: string | null | undefined): AdminTabKey | null {
  if (!raw) return null;
  const key = LEGACY_TAB_ALIASES[raw] ?? raw;
  return ADMIN_TABS.some((t) => t.key === key) ? (key as AdminTabKey) : null;
}

export function tabMeta(key: AdminTabKey): NavItem {
  return ADMIN_TABS.find((t) => t.key === key) ?? OVERVIEW;
}

export function groupOf(key: NavKey): NavGroup | null {
  return NAV_GROUPS.find((g) => g.items.some((i) => i.key === key)) ?? null;
}

export function hrefForTab(key: NavKey): string {
  const item = NAV_GROUPS.flatMap((g) => g.items).find((t) => t.key === key);
  return item?.href ?? `/admin?tab=${key}`;
}
