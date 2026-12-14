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
  | 'redo'
  | 'video'
  | 'camera'
  | 'gauge'
  | 'wifi'
  | 'mail'
  | 'flame'
  | 'pause'
  | 'moon'
  | 'tag'
  | 'pen'
  | 'eraser'
  | 'mouse'
  | 'target'
  | 'compass'
  | 'laptop'
  | 'smartphone'
  | 'cpu'
  | 'activity'
  | 'graduation'
  | 'briefcase'
  | 'key'
  | 'message'
  | 'reply'
  | 'bot'
  | 'bolt'
  | 'book'
  | 'clipboard'
  | 'thumbs-up'
  | 'thumbs-down'
  | 'zoom-in'
  | 'zoom-out'
  | 'maximize'
  | 'minimize'
  | 'file'
  | 'help'
  | 'bulb'
  | 'rocket'
  | 'arrow-up'
  | 'arrow-down'
  | 'arrow-up-to-line'
  | 'check-double';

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
  redo: <path d="m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />,
  video: (
    <>
      <rect x="2.5" y="6" width="13.5" height="12" rx="2.5" />
      <path d="m16 10 5.5-3v10L16 14Z" />
    </>
  ),
  camera: (
    <>
      <path d="M4 7.5h3l1.5-2.5h7L17 7.5h3a1.5 1.5 0 0 1 1.5 1.5v9.5A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5V9A1.5 1.5 0 0 1 4 7.5Z" />
      <circle cx="12" cy="13.5" r="3.2" />
    </>
  ),
  gauge: (
    <>
      <path d="M4.5 16.5a8.5 8.5 0 1 1 15 0" />
      <path d="m12 13 4-4" />
      <circle cx="12" cy="13.5" r="1.2" />
    </>
  ),
  wifi: (
    <>
      <path d="M3 9.5a13 13 0 0 1 18 0" />
      <path d="M6.5 13a8.5 8.5 0 0 1 11 0" />
      <path d="M10 16.5a4 4 0 0 1 4 0" />
      <path d="M12 19.5h.01" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.2" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  flame: (
    <path d="M12 3s4.5 3.6 4.5 8a4.5 4.5 0 1 1-9 0c0-2.4 1.2-4.4 2.4-5.8 0 1.6.9 2.5 2.1 2.5C12 5.4 12 3 12 3Z" />
  ),
  pause: (
    <>
      <rect x="6.5" y="5" width="3.8" height="14" rx="1.2" />
      <rect x="13.7" y="5" width="3.8" height="14" rx="1.2" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />,
  tag: (
    <>
      <path d="M4 12V5a1 1 0 0 1 1-1h7l8 8-7 7Z" />
      <circle cx="8.5" cy="8.5" r="1" />
    </>
  ),
  pen: <path d="M15.5 4.5 19.5 8.5 8 20H4v-4Z" />,
  eraser: (
    <>
      <path d="m7 20 11-11a2.1 2.1 0 0 0 0-3l-2-2a2.1 2.1 0 0 0-3 0L3.5 13.5a2.1 2.1 0 0 0 0 3L7 20Z" />
      <path d="M7 20h13" />
    </>
  ),
  mouse: (
    <>
      <rect x="6" y="3" width="12" height="18" rx="6" />
      <path d="M12 7v4" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m15.2 8.8-2 5.2-5.2 2 2-5.2Z" />
    </>
  ),
  laptop: (
    <>
      <rect x="4" y="5" width="16" height="11" rx="1.8" />
      <path d="M2.5 19h19" />
    </>
  ),
  smartphone: (
    <>
      <rect x="6.5" y="3" width="11" height="18" rx="2.2" />
      <path d="M11 17.5h2" />
    </>
  ),
  cpu: (
    <>
      <rect x="6.5" y="6.5" width="11" height="11" rx="2" />
      <rect x="10" y="10" width="4" height="4" rx="0.5" />
      <path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3" />
    </>
  ),
  activity: <path d="M3 12h4l2.5-6.5L13 18.5l2.5-6.5H21" />,
  graduation: (
    <>
      <path d="M2.5 9.5 12 5l9.5 4.5L12 14Z" />
      <path d="M6.5 11.5v4.5c0 1.8 2.5 3 5.5 3s5.5-1.2 5.5-3v-4.5" />
      <path d="M20.5 10v5.5" />
    </>
  ),
  briefcase: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M8.5 7V5a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 5v2M3 12.5h18" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="14.5" r="4" />
      <path d="M11.2 12 20 3.5M17.5 6l2.5 2.5M15 8.5l2 2" />
    </>
  ),
  message: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9A2.5 2.5 0 0 1 17.5 17H9l-5 4Z" />
      <path d="M8 9h8M8 12.5h5" />
    </>
  ),
  reply: (
    <>
      <path d="M9 8 4 12l5 4" />
      <path d="M4 12h10a5 5 0 0 1 5 5v2" />
    </>
  ),
  bot: (
    <>
      <rect x="4" y="7" width="16" height="12" rx="3.5" />
      <path d="M12 3v4M9 12.5h.01M15 12.5h.01M9.5 16h5" />
    </>
  ),
  bolt: <path d="M13 2.5 5 13h6l-1 8.5L18 11h-6Z" />,
  book: (
    <>
      <path d="M4 5a2 2 0 0 1 2-2h5v17H6a2 2 0 0 0-2 2Z" />
      <path d="M20 5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 1 2 2Z" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5" y="5" width="14" height="16" rx="2" />
      <path d="M9 5V3.5h6V5M9 11h6M9 15h4" />
    </>
  ),
  'thumbs-up': (
    <path d="M7 10v10H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Zm0 0 3.5-6.5a1.5 1.5 0 0 1 2.7.9V9h5.3a1.8 1.8 0 0 1 1.8 2.1l-1.2 6.5A2 2 0 0 1 17.1 20H7" />
  ),
  'thumbs-down': (
    <path d="M7 14V4H4a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1Zm0 0 3.5 6.5a1.5 1.5 0 0 0 2.7-.9V15h5.3a1.8 1.8 0 0 0 1.8-2.1l-1.2-6.5A2 2 0 0 0 17.1 4H7" />
  ),
  'zoom-in': (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 4.5 4.5M10.5 8v5M8 10.5h5" />
    </>
  ),
  'zoom-out': (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 4.5 4.5M8 10.5h5" />
    </>
  ),
  maximize: (
    <path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3" />
  ),
  minimize: (
    <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3m8 0v-3a2 2 0 0 1 2-2h3" />
  ),
  file: (
    <>
      <path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
      <path d="M14 3v5h5" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9.2a2.6 2.6 0 0 1 4.9 1c0 1.8-2.4 2.2-2.4 3.8M12 17h.01" />
    </>
  ),
  bulb: (
    <>
      <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.7.5 1.1 1.3 1.2 2.1h4.6c.1-.8.5-1.6 1.2-2.1A6 6 0 0 0 12 3Z" />
    </>
  ),
  rocket: (
    <>
      <path d="M12 3c4 2 6 6.5 6 11l-3 2-3-2-3 2-3-2c0-4.5 2-9 6-11Z" />
      <circle cx="12" cy="10" r="1.5" />
      <path d="M9 16v4l3-1.5L15 20v-4" />
    </>
  ),
  'arrow-up': <path d="M12 19V5M6 11l6-6 6 6" />,
  'arrow-down': <path d="M12 5v14M6 13l6 6 6-6" />,
  'arrow-up-to-line': <path d="M5 5h14M12 19V9M7 14l5-5 5 5" />,
  'check-double': <path d="m2.5 12.5 4.5 4.5 9-9M10 17l2.5 2 9-9" />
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
