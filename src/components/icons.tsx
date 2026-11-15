'use client';

/**
 * Jeu d'icônes unique du back-office — tracé 1,6 px, grille 24, aucune
 * dépendance externe. Une seule famille visuelle : pas d'emoji ni de SVG
 * inline ailleurs dans l'interface. Tailles : `h-4 w-4` (défaut, contrôles),
 * `h-3.5 w-3.5` (dans un badge ou un texte dense), `h-5 w-5` (états vides).
 */

export type IconName =
  | 'overview'
  | 'inbox'
  | 'routing'
  | 'team'
  | 'clock'
  | 'calendar'
  | 'agent'
  | 'knowledge'
  | 'canned'
  | 'workflow'
  | 'test'
  | 'code'
  | 'prechat'
  | 'megaphone'
  | 'integrations'
  | 'webhooks'
  | 'stats'
  | 'shield'
  | 'health'
  | 'search'
  | 'chevron-right'
  | 'chevron-down'
  | 'plus'
  | 'external'
  | 'menu'
  | 'close'
  | 'check'
  | 'alert'
  | 'copy'
  | 'refresh'
  | 'trash'
  | 'edit'
  | 'arrow-left'
  | 'arrow-right'
  | 'logout'
  | 'panel-collapse'
  | 'play'
  | 'sparkles'
  | 'info'
  | 'bell'
  | 'lock'
  | 'mic'
  | 'paperclip'
  | 'send'
  | 'user'
  | 'globe'
  | 'monitor'
  | 'star'
  | 'more'
  | 'filter'
  | 'trend-up'
  | 'trend-down'
  | 'phone'
  | 'panel-right'
  | 'pointer'
  | 'eye'
  | 'download'
  | 'upload'
  | 'undo'
  | 'redo';

const PATHS: Record<IconName, React.ReactNode> = {
  overview: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  inbox: <path d="M21 12a8 8 0 0 1-8 8H8l-5 3 1.4-4.2A8 8 0 1 1 21 12Z" />,
  routing: (
    <>
      <path d="M4 6h4l4 6 4 6h4" />
      <path d="M4 18h4l2-3" />
      <path d="M17 3l3 3-3 3M17 15l3 3-3 3" />
    </>
  ),
  team: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
      <path d="M16 5.5a3.2 3.2 0 0 1 0 6.4M17 14.6a5.2 5.2 0 0 1 3.5 5.4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    </>
  ),
  agent: (
    <>
      <rect x="4" y="7" width="16" height="12" rx="3" />
      <path d="M12 3v4M9 12.5h.01M15 12.5h.01M9.5 16h5" />
    </>
  ),
  knowledge: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5Z" />
      <path d="M4 5.5v15M19 18v3H6.5" />
    </>
  ),
  canned: <path d="M13 3 4.5 13.5H11L10 21l8.5-10.5H12L13 3Z" />,
  workflow: (
    <>
      <rect x="3" y="4" width="6" height="5" rx="1.5" />
      <rect x="15" y="15" width="6" height="5" rx="1.5" />
      <path d="M9 6.5h4a2 2 0 0 1 2 2V15" />
      <path d="M3 15.5h3.5a2 2 0 0 0 2-2V9" />
    </>
  ),
  test: (
    <>
      <path d="M9 3h6M10 3v5.5L5.5 17a2.5 2.5 0 0 0 2.2 4h8.6a2.5 2.5 0 0 0 2.2-4L14 8.5V3" />
      <path d="M7.5 14h9" />
    </>
  ),
  code: <path d="M9 7 4 12l5 5M15 7l5 5-5 5" />,
  prechat: (
    <>
      <path d="M6 3h8l4 4v14H6Z" />
      <path d="M14 3v4h4M9 12h6M9 16h4" />
    </>
  ),
  megaphone: (
    <>
      <path d="M4 10v4a2 2 0 0 0 2 2h2l9 4V4L8 8H6a2 2 0 0 0-2 2Z" />
      <path d="M8 16v4h3v-3" />
    </>
  ),
  integrations: (
    <>
      <path d="M9 3v4M15 3v4" />
      <path d="M6 7h12v4a6 6 0 0 1-12 0Z" />
      <path d="M12 17v4" />
    </>
  ),
  webhooks: (
    <>
      <path d="M9 8.5a3.5 3.5 0 1 1 6 2.4l-3 4.1" />
      <path d="M6 17.5a3.5 3.5 0 0 1 3-5.3h5" />
      <path d="M15 20.5a3.5 3.5 0 0 0 3-5.3l-1.5-2.2" />
    </>
  ),
  stats: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4.5 6v5.5c0 4.5 3 8 7.5 9.5 4.5-1.5 7.5-5 7.5-9.5V6Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  health: <path d="M2 12h4l2.5-6 4 13L15 12h7" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m16.5 16.5 4 4" />
    </>
  ),
  'chevron-right': <path d="m9 5 7 7-7 7" />,
  'chevron-down': <path d="m5 9 7 7 7-7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  close: <path d="M18 6 6 18M6 6l12 12" />,
  check: <path d="m4 12 5 5L20 6" />,
  alert: (
    <>
      <path d="M12 4 2.5 20h19Z" />
      <path d="M12 10v4M12 17h.01" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M15 6V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1" />
    </>
  ),
  refresh: <path d="M20 11a8 8 0 1 0-2.5 6.5M20 5v6h-6" />,
  trash: (
    <>
      <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" />
      <path d="M10 11v5M14 11v5" />
    </>
  ),
  edit: <path d="M4 20h4L20 8l-4-4L4 16Z" />,
  'arrow-left': <path d="M20 12H4M10 6l-6 6 6 6" />,
  'arrow-right': <path d="M4 12h16M14 6l6 6-6 6" />,
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5M21 12H9" />
    </>
  ),
  'panel-collapse': <path d="M11 19l-7-7 7-7m8 14-7-7 7-7" />,
  play: <path d="M7 4.5v15l13-7.5-13-7.5Z" />,
  sparkles: (
    <>
      <path d="M11 3l1.8 4.9L17.7 9.7 12.8 11.5 11 16.4l-1.8-4.9L4.3 9.7l4.9-1.8Z" />
      <path d="M18 15l.9 2.4 2.4.9-2.4.9L18 21.6l-.9-2.4-2.4-.9 2.4-.9Z" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15Z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    </>
  ),
  paperclip: <path d="m20 11.5-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7" />,
  send: (
    <>
      <path d="M21 3 10.5 13.5" />
      <path d="M21 3 14.5 21l-4-7.5L3 9.5Z" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.8" />
      <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5S9.7 5.9 12 3.5Z" />
    </>
  ),
  monitor: (
    <>
      <rect x="3" y="4" width="18" height="12.5" rx="2" />
      <path d="M8.5 20.5h7M12 16.5v4" />
    </>
  ),
  star: <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z" />,
  more: (
    <>
      <path d="M6 12h.01M12 12h.01M18 12h.01" />
    </>
  ),
  filter: <path d="M4 5h16l-6 7.5V19l-4 1.5v-8Z" />,
  'trend-up': <path d="m3.5 16.5 6-6 4 4 7-7M15 7.5h5.5V13" />,
  'trend-down': <path d="m3.5 7.5 6 6 4-4 7 7M15 16.5h5.5V11" />,
  phone: (
    <path d="M6.5 3.5h3l1.5 4-2 1.3a10 10 0 0 0 6.2 6.2l1.3-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2Z" />
  ),
  'panel-right': (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M15 4v16" />
    </>
  ),
  pointer: <path d="m5 3 6.5 17 2.3-7.2L21 10.5Z" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  download: <path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 20h14" />,
  upload: <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 20h14" />,
  undo: <path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />,
  redo: <path d="m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
};

export function Icon({
  name,
  className = 'h-4 w-4',
  strokeWidth = 1.6
}: {
  name: IconName;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {PATHS[name]}
    </svg>
  );
}
