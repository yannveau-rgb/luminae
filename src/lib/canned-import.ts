/**
 * Importation & exportation multi-plateformes des réponses rapides :
 * - CSV / TSV (UTF-8 BOM, séparateur virgule, point-virgule ou tabulation, champs multi-lignes)
 * - JSON (tableaux directs ou exports Crisp, Zendesk Macros, Intercom, Freshdesk, Front, HelpScout)
 * - Markdown (`## Titre` + `/raccourci` optionnel + corps)
 * - Conversion automatique des variables concurrentes vers `{{contact}}` et `{{agent}}`.
 */

import { cannedHtmlToText, decodeCannedContent } from './canned-format.ts';

export interface ImportedCannedDraft {
  title: string;
  shortcode: string;
  folder: string;
  content: string;
  sourceRow: number;
}

export interface CannedParseResult {
  items: ImportedCannedDraft[];
  warnings: string[];
  detectedFormat: 'csv' | 'json' | 'markdown';
  rawHeaders?: string[];
}

/** Normalise un raccourci `/...` (minuscules, sans accents, `[a-z0-9_-]`, max 40 car.). */
export function normalizeShortcode(raw: string, fallbackTitle: string): string {
  const clean = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/^\/+/, '')
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/_+/g, '_')
      .slice(0, 40);

  const primary = clean(raw || '');
  if (primary) return primary;
  const fromTitle = clean(fallbackTitle || '');
  return fromTitle || 'reponse';
}

/** Convertit les variables des plateformes concurrentes vers la syntaxe Luminae. */
export function convertCompetitorVariables(text: string): string {
  if (!text) return '';
  let out = text;

  const contactPatterns: RegExp[] = [
    /\{\{\s*(?:user|visitor|customer|contact|client|requester|ticket\.requester)\.(?:first_?name|last_?name|full_?name|name)\s*(?:\|[^}]*)?\}\}/gi,
    /\{\{\s*(?:first_?name|full_?name|user_name|customer_name|visitor_name|contact_name|prenom|prénom|nom)\s*(?:\|[^}]*)?\}\}/gi,
    /(?<!\{)\{\s*(?:first_?name|name|prenom|prénom|customer_name|contact_name)\s*\}(?!\})/gi,
    /%\s*(?:user\.name|customer\.name|contact\.name)\s*%/gi
  ];
  for (const re of contactPatterns) {
    out = out.replace(re, '{{contact}}');
  }

  const agentPatterns: RegExp[] = [
    /\{\{\s*(?:agent|operator|current_user|assignee|ticket\.assignee)\.(?:first_?name|last_?name|full_?name|name)\s*(?:\|[^}]*)?\}\}/gi,
    /\{\{\s*(?:agent_name|operator_name|admin_name|conseiller)\s*(?:\|[^}]*)?\}\}/gi,
    /(?<!\{)\{\s*(?:agent_name|agent)\s*\}(?!\})/gi
  ];
  for (const re of agentPatterns) {
    out = out.replace(re, '{{agent}}');
  }

  return out;
}

/** Formate un texte brut en HTML simple sûr, tout en préservant du HTML existant basique. */
function toImportedHtml(rawBody: string): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return '';
  if (/<(p|br|ul|ol|li|strong|b|em|i|a|div|h[1-6])\b/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .split(/\n{2,}/)
    .map((para) => `<p>${para.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** Analyse RFC-4180 (avec auto-détection `,`, `;` ou `\t` et guillemets multi-lignes). */
function parseDelimitedTable(rawText: string): { headers: string[]; rows: string[][] } {
  const clean = rawText.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';

  const countChar = (ch: string) => {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < firstLine.length; i++) {
      const c = firstLine[i];
      if (c === '"') inQuotes = !inQuotes;
      else if (!inQuotes && c === ch) count++;
    }
    return count;
  };
  const sepCandidates: Array<[string, number]> = [
    [';', countChar(';')],
    [',', countChar(',')],
    ['\t', countChar('\t')]
  ];
  sepCandidates.sort((a, b) => b[1] - a[1]);
  const delimiter = sepCandidates[0][1] > 0 ? sepCandidates[0][0] : ',';

  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((v) => v.trim().length > 0)) matrix.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((v) => v.trim().length > 0)) matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((v) => v.trim().length > 0)) matrix.push(row);
  }

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h) => h.trim());
  const rows = matrix.slice(1);
  return { headers, rows };
}

function normalizeHeaderKey(h: string): string {
  return h
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const TITLE_KEYS = new Set(['title', 'titre', 'name', 'nom', 'subject', 'sujet', 'label']);
const SHORTCODE_KEYS = new Set(['shortcode', 'raccourci', 'shortcut', 'command', 'commande', 'slash', 'slug', 'trigger', 'code', 'keyword', 'mot_cle']);
const FOLDER_KEYS = new Set(['folder', 'dossier', 'category', 'categorie', 'group', 'groupe', 'section', 'folder_name', 'tag']);
const CONTENT_KEYS = new Set(['content', 'contenu', 'body', 'message', 'texte', 'text', 'reponse', 'response', 'reply', 'answer', 'html', 'content_html', 'description', 'comment_value', 'value']);

function pickField(record: Record<string, unknown>, candidates: Set<string>): string {
  for (const [k, v] of Object.entries(record)) {
    const nk = normalizeHeaderKey(k);
    if (candidates.has(nk) && v !== null && v !== undefined) {
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number') return String(v);
    }
  }
  return '';
}

function extractZendeskOrGenericObject(raw: Record<string, unknown>): {
  title: string;
  shortcode: string;
  folder: string;
  content: string;
} {
  let title = pickField(raw, TITLE_KEYS);
  let shortcode = pickField(raw, SHORTCODE_KEYS);
  let folder = pickField(raw, FOLDER_KEYS);
  let content = pickField(raw, CONTENT_KEYS);

  // Zendesk Macros : { title, active, actions: [{ field: "comment_value"|"comment_value_html", value: "..." }] }
  if (!content && Array.isArray(raw.actions)) {
    for (const act of raw.actions) {
      if (act && typeof act === 'object') {
        const a = act as Record<string, unknown>;
        if ((a.field === 'comment_value_html' || a.field === 'comment_value') && typeof a.value === 'string') {
          content = a.value;
          break;
        }
      }
    }
  }
  // Crisp Shortcuts : { segments: [...], text: "...", name: "...", key: "..." }
  if (!content && Array.isArray(raw.locales) && raw.locales[0] && typeof raw.locales[0] === 'object') {
    const loc = raw.locales[0] as Record<string, unknown>;
    if (typeof loc.text === 'string') content = loc.text;
    else if (typeof loc.content === 'string') content = loc.content;
  }
  if (!folder && Array.isArray(raw.segments) && typeof raw.segments[0] === 'string') {
    folder = raw.segments[0];
  }
  if (!title && content) {
    title = cannedHtmlToText(content).split('\n')[0]?.slice(0, 60) || 'Réponse importée';
  }
  return { title, shortcode, folder, content };
}

function deduplicateShortcodes(items: ImportedCannedDraft[]): ImportedCannedDraft[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    const base = it.shortcode;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    if (count === 0) return it;
    const suffix = `_${count + 1}`;
    return {
      ...it,
      shortcode: `${base.slice(0, 40 - suffix.length)}${suffix}`
    };
  });
}

/**
 * Parse un fichier CSV/TSV, JSON ou Markdown en brouillons de réponses rapides.
 */
export function parseCannedFile(
  rawText: string,
  fileName?: string,
  opts: { convertVars?: boolean } = {}
): CannedParseResult {
  const convertVars = opts.convertVars ?? true;
  const cleanText = rawText.replace(/^\uFEFF/, '').trim();
  const warnings: string[] = [];

  if (!cleanText) {
    return { items: [], warnings: ['Le contenu fourni est vide.'], detectedFormat: 'csv' };
  }

  const ext = (fileName ?? '').toLowerCase();
  const looksJson = ext.endsWith('.json') || cleanText.startsWith('[') || cleanText.startsWith('{');

  if (looksJson) {
    try {
      const parsed = JSON.parse(cleanText) as unknown;
      let list: unknown[] = [];
      if (Array.isArray(parsed)) {
        list = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const containerKey = ['macros', 'shortcuts', 'canned_responses', 'responses', 'items', 'data'].find((k) =>
          Array.isArray(obj[k])
        );
        if (containerKey) list = obj[containerKey] as unknown[];
      }

      const items: ImportedCannedDraft[] = [];
      list.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') return;
        const extracted = extractZendeskOrGenericObject(entry as Record<string, unknown>);
        const rawBody = convertVars ? convertCompetitorVariables(extracted.content) : extracted.content;
        const html = toImportedHtml(rawBody);
        if (!html) {
          warnings.push(`Entrée JSON #${idx + 1} ignorée : contenu vide.`);
          return;
        }
        const title = (extracted.title || `Réponse #${idx + 1}`).slice(0, 120);
        items.push({
          title,
          shortcode: normalizeShortcode(extracted.shortcode, title),
          folder: (extracted.folder || 'Import').slice(0, 60),
          content: html.slice(0, 8000),
          sourceRow: idx + 1
        });
      });

      return { items: deduplicateShortcodes(items), warnings, detectedFormat: 'json' };
    } catch {
      if (ext.endsWith('.json')) {
        return {
          items: [],
          warnings: ['Le fichier JSON semble invalide ou mal formaté.'],
          detectedFormat: 'json'
        };
      }
    }
  }

  const looksMarkdown =
    ext.endsWith('.md') ||
    (!cleanText.includes(',') && !cleanText.includes(';') && /^##\s+/m.test(cleanText));

  if (looksMarkdown && /^#{1,3}\s+/m.test(cleanText)) {
    const blocks = cleanText.split(/(?=^#{1,3}\s+)/m).filter((b) => b.trim());
    const items: ImportedCannedDraft[] = [];
    blocks.forEach((blk, idx) => {
      const lines = blk.split(/\r?\n/);
      const titleLine = lines[0].replace(/^#{1,3}\s+/, '').trim();
      let bodyStart = 1;
      let shortcodeRaw = '';
      let folderRaw = 'Import';

      for (let i = 1; i < Math.min(lines.length, 4); i++) {
        const l = lines[i].trim();
        const scMatch = /^(?:raccourci|shortcode)\s*:\s*\/?([a-zA-Z0-9_-]+)/i.exec(l) || /^\/([a-zA-Z0-9_-]+)$/.exec(l);
        const fMatch = /^(?:dossier|folder|categorie)\s*:\s*(.+)$/i.exec(l);
        if (scMatch) {
          shortcodeRaw = scMatch[1];
          bodyStart = i + 1;
        } else if (fMatch) {
          folderRaw = fMatch[1].trim();
          bodyStart = i + 1;
        } else if (l === '') {
          bodyStart = i + 1;
        } else {
          break;
        }
      }

      const rawBody = lines.slice(bodyStart).join('\n').trim();
      const bodyWithVars = convertVars ? convertCompetitorVariables(rawBody) : rawBody;
      const html = toImportedHtml(bodyWithVars);
      if (!titleLine || !html) {
        warnings.push(`Bloc Markdown #${idx + 1} ignoré : titre ou contenu manquant.`);
        return;
      }
      items.push({
        title: titleLine.slice(0, 120),
        shortcode: normalizeShortcode(shortcodeRaw, titleLine),
        folder: folderRaw.slice(0, 60) || 'Import',
        content: html.slice(0, 8000),
        sourceRow: idx + 1
      });
    });

    return { items: deduplicateShortcodes(items), warnings, detectedFormat: 'markdown' };
  }

  // CSV / TSV
  const { headers, rows } = parseDelimitedTable(cleanText);
  if (headers.length === 0 || rows.length === 0) {
    return {
      items: [],
      warnings: ['Aucune ligne exploitable détectée dans le tableau CSV/TSV.'],
      detectedFormat: 'csv',
      rawHeaders: headers
    };
  }

  const normalizedHeaders = headers.map(normalizeHeaderKey);
  const idxOf = (set: Set<string>) => normalizedHeaders.findIndex((h) => set.has(h));
  let titleIdx = idxOf(TITLE_KEYS);
  const shortcodeIdx = idxOf(SHORTCODE_KEYS);
  const folderIdx = idxOf(FOLDER_KEYS);
  let contentIdx = idxOf(CONTENT_KEYS);

  // Repli positionnel si en-têtes personnalisés : 2 colonnes -> titre, contenu ; >= 3 -> titre, raccourci, contenu
  if (contentIdx === -1 && headers.length >= 2) {
    titleIdx = titleIdx === -1 ? 0 : titleIdx;
    contentIdx = headers.length === 2 ? 1 : headers.length >= 4 ? 3 : 2;
    warnings.push('Colonnes reconnues par position (ajoutez des en-têtes « titre, raccourci, dossier, contenu » pour un mappage exact).');
  }

  const items: ImportedCannedDraft[] = [];
  rows.forEach((cols, rIdx) => {
    const titleRaw = (titleIdx >= 0 ? cols[titleIdx] : '')?.trim() || '';
    const shortcodeRaw = (shortcodeIdx >= 0 ? cols[shortcodeIdx] : '')?.trim() || '';
    const folderRaw = (folderIdx >= 0 ? cols[folderIdx] : '')?.trim() || 'Import';
    const contentRaw = (contentIdx >= 0 ? cols[contentIdx] : '')?.trim() || '';

    const converted = convertVars ? convertCompetitorVariables(contentRaw) : contentRaw;
    const html = toImportedHtml(converted);
    if (!html) {
      warnings.push(`Ligne ${rIdx + 2} ignorée : contenu vide.`);
      return;
    }
    const title = (titleRaw || cannedHtmlToText(html).split('\n')[0]?.slice(0, 60) || `Réponse #${rIdx + 1}`).slice(0, 120);
    items.push({
      title,
      shortcode: normalizeShortcode(shortcodeRaw, title),
      folder: folderRaw.slice(0, 60) || 'Import',
      content: html.slice(0, 8000),
      sourceRow: rIdx + 2
    });
  });

  return {
    items: deduplicateShortcodes(items),
    warnings,
    detectedFormat: 'csv',
    rawHeaders: headers
  };
}

function escapeCsvCell(v: string): string {
  const s = v ?? '';
  if (/[;"\n\r,]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Génère un modèle CSV UTF-8 BOM prêt à ouvrir dans Excel ou Google Sheets. */
export function buildCannedCsvTemplate(): string {
  const rows = [
    ['titre', 'raccourci', 'dossier', 'contenu'],
    [
      'Accueil standard',
      'bonjour',
      'Général',
      'Bonjour {{contact}}, je prends en charge votre demande. Comment puis-je vous aider ?'
    ],
    [
      'Suivi de remboursement',
      'remboursement',
      'Facturation',
      'Votre remboursement est en cours de traitement. Il apparaîtra sur votre compte sous 3 à 5 jours ouvrés.'
    ],
    [
      'Clôture polie',
      'merci',
      'Général',
      'Je reste à votre disposition {{contact}}. Très bonne journée, {{agent}}.'
    ]
  ];
  return '\uFEFF' + rows.map((r) => r.map(escapeCsvCell).join(';')).join('\r\n');
}

/** Exporte les réponses rapides actuelles au format CSV (séparateur `;` compatible Excel FR). */
export function exportCannedToCsv(
  items: Array<{ title: string; shortcode: string; folder: string; content: string; visibility: string }>
): string {
  const rows: string[][] = [['titre', 'raccourci', 'dossier', 'visibilite', 'contenu']];
  for (const item of items) {
    const decoded = decodeCannedContent(item.content);
    rows.push([
      item.title,
      item.shortcode,
      item.folder,
      item.visibility === 'shared' ? 'partagee' : 'personnelle',
      decoded.text || decoded.html
    ]);
  }
  return '\uFEFF' + rows.map((r) => r.map(escapeCsvCell).join(';')).join('\r\n');
}
