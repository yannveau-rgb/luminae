/**
 * Encodage / décodage du contenu riche (HTML formaté + médias joints) des
 * réponses rapides (`canned_responses.content`), sans migration SQL requise.
 */

export interface CannedMediaItem {
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  url?: string | null;
}

export const CANNED_MEDIA_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'video/webm',
  'video/mp4'
]);

const MEDIA_MARKER_START = '<!--LUMINAE_CANNED_MEDIA:';
const MEDIA_MARKER_END = '-->';

/** Convertit du HTML simple en texte lisible (aperçus de liste, recherche). */
export function cannedHtmlToText(html: string): string {
  return html
    .replace(/<\s*(br|\/p|\/div|\/li)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Valide et nettoie une liste de médias destinés à une réponse rapide. */
export function validateCannedMedia(input: unknown): CannedMediaItem[] {
  if (!Array.isArray(input)) return [];
  const out: CannedMediaItem[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const storage_path = typeof item.storage_path === 'string' ? item.storage_path.trim() : '';
    const file_name = typeof item.file_name === 'string' ? item.file_name.trim().slice(0, 120) : 'media';
    const mime_type = typeof item.mime_type === 'string' ? item.mime_type.trim().toLowerCase() : '';
    const size_bytes = typeof item.size_bytes === 'number' && Number.isFinite(item.size_bytes) ? Math.max(0, item.size_bytes) : 0;

    if (!storage_path.startsWith('canned/') || storage_path.includes('..')) continue;
    if (!CANNED_MEDIA_MIME.has(mime_type)) continue;
    out.push({ storage_path, file_name: file_name || 'media', mime_type, size_bytes });
    if (out.length >= 6) break;
  }
  return out;
}

/** Sépare le HTML et la liste de médias depuis la colonne `canned_responses.content`. */
export function decodeCannedContent(raw: string | null | undefined): {
  html: string;
  text: string;
  media: CannedMediaItem[];
} {
  if (!raw || typeof raw !== 'string') {
    return { html: '', text: '', media: [] };
  }
  const idx = raw.lastIndexOf(MEDIA_MARKER_START);
  let htmlPart = raw;
  let media: CannedMediaItem[] = [];

  if (idx !== -1) {
    const endIdx = raw.indexOf(MEDIA_MARKER_END, idx + MEDIA_MARKER_START.length);
    if (endIdx !== -1) {
      const jsonStr = raw.slice(idx + MEDIA_MARKER_START.length, endIdx);
      htmlPart = raw.slice(0, idx).trim();
      try {
        const parsed = JSON.parse(jsonStr);
        media = validateCannedMedia(parsed);
      } catch {
        media = [];
      }
    }
  }

  return {
    html: htmlPart,
    text: cannedHtmlToText(htmlPart),
    media
  };
}

/** Empaquette le HTML assaini et les médias validés dans la colonne `content`. */
export function encodeCannedContent(safeHtml: string, media: CannedMediaItem[]): string {
  const cleanHtml = safeHtml.trim();
  const cleanMedia = validateCannedMedia(media);
  if (cleanMedia.length === 0) return cleanHtml;
  return `${cleanHtml}${cleanHtml ? '\n' : ''}${MEDIA_MARKER_START}${JSON.stringify(cleanMedia)}${MEDIA_MARKER_END}`;
}
