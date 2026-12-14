import { safeHref } from './safe-url.ts';

export interface MarkdownImage {
  alt: string;
  url: string;
}

export interface MarkdownVideo {
  title: string;
  url: string;
}

export interface MarkdownLink {
  label: string;
  url: string;
}

export interface ParsedMarkdownMedia {
  text: string;
  images: MarkdownImage[];
  videos: MarkdownVideo[];
  links: MarkdownLink[];
}

const IMAGE_RE = /!\[([^\]]{0,120})\]\((https?:\/\/[^\s)]+)\)/g;
const LINK_RE = /\[([^\]]{2,80})\]\((https?:\/\/[^\s)]+|tel:[+\d\s.-]{6,25})\)/g;

function isVideoMediaSyntax(alt: string, url: string): boolean {
  if (/^video\s*:/i.test(alt.trim())) return true;
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return /\.(mp4|webm|mov)$/.test(pathname);
  } catch {
    return false;
  }
}

/**
 * Extrait les images (`![alt](https://...)`), vidéos (`![video:titre](https://...)` ou `.mp4`/`.webm`)
 * et liens Markdown (`[label](https://...|tel:...)`) en validant chaque URL via `safeHref`.
 */
export function parseMarkdownMedia(content: string): ParsedMarkdownMedia {
  if (!content) return { text: '', images: [], videos: [], links: [] };

  const images: MarkdownImage[] = [];
  const videos: MarkdownVideo[] = [];
  const withoutImages = content.replace(IMAGE_RE, (full, alt: string, rawUrl: string) => {
    const safe = safeHref(rawUrl);
    if (!safe) return full;
    const cleanAlt = alt.trim();
    if (isVideoMediaSyntax(cleanAlt, safe)) {
      const cleanTitle = cleanAlt.replace(/^video\s*:\s*/i, '').trim() || 'Vidéo';
      videos.push({ title: cleanTitle, url: safe });
    } else {
      images.push({ alt: cleanAlt, url: safe });
    }
    return '';
  });

  const links: MarkdownLink[] = [];
  const withoutLinks = withoutImages.replace(LINK_RE, (full, label: string, rawUrl: string) => {
    const safe = rawUrl.startsWith('tel:') ? rawUrl.replace(/\s+/g, '') : safeHref(rawUrl);
    if (!safe) return full;
    links.push({ label, url: safe });
    return label;
  });

  const cleanedText = withoutLinks.replace(/\n{3,}/g, '\n\n').trim();
  return { text: cleanedText, images, videos, links };
}
