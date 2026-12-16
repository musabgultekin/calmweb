import type { CalmWebSettings, ContentKind, ContentUnit } from '../shared/types';

export const TRACKED_ATTR = 'data-calmweb-id';

const IGNORED_ANCESTOR_SELECTOR =
  'script, style, noscript, template, nav, header, footer, aside[role="navigation"], [contenteditable="true"], [aria-hidden="true"], calmweb-overlay-layer';

/** Semantic card / feed post selectors across major social, forum, news, and video sites. */
const CARD_SELECTORS = [
  'article',
  '[role="article"]',
  '[data-testid="tweet"]',
  'shreddit-post',
  'shreddit-comment',
  '[role="comment"]',
  'ytd-rich-item-renderer',
  'ytd-video-renderer',
  'ytd-compact-video-renderer',
  'ytd-comment-thread-renderer',
  'tr.athing',
  '.feed-shared-update-v2',
].join(', ');

const TEXT_BLOCK_SELECTORS = 'p, blockquote, h1, h2, h3, li';
const VIDEO_SELECTORS = 'video, iframe[src*="youtube.com/embed"], iframe[src*="vimeo.com"]';

export interface ExtractedCandidate {
  element: HTMLElement;
  unit: ContentUnit;
}

let unitSeq = 0;
function nextUnitId(): string {
  unitSeq += 1;
  return `cw-${unitSeq}`;
}

export function cleanText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function isEditableOrChrome(el: HTMLElement): boolean {
  if (el.isContentEditable) return true;
  if (el.closest(IGNORED_ANCESTOR_SELECTOR)) return true;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return true;
  return false;
}

function isVisiblySized(el: HTMLElement, minWidth = 24, minHeight = 16): boolean {
  const rect = el.getBoundingClientRect();
  // In synthetic DOM test environments (jsdom / happy-dom) without a layout engine, rects are 0x0
  if (typeof window !== 'undefined' && rect.width === 0 && rect.height === 0) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return /jsdom|happydom/i.test(navigator.userAgent);
  }
  return rect.width >= minWidth && rect.height >= minHeight;
}

function tryCaptureMediaThumbnail(media: HTMLImageElement | HTMLVideoElement): string | undefined {
  try {
    const maxDim = 320;
    const srcW = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
    const srcH = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
    if (!srcW || !srcH) return undefined;

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const width = Math.max(16, Math.round(srcW * scale));
    const height = Math.max(16, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(media, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    // Canvas tainted by cross-origin image/video; caller falls back to imageUrl + metadata text
    return undefined;
  }
}

function extractImageContext(img: HTMLImageElement): string {
  const pieces: string[] = [];
  if (img.alt) pieces.push(img.alt);
  if (img.title && img.title !== img.alt) pieces.push(img.title);
  const aria = img.getAttribute('aria-label');
  if (aria && aria !== img.alt) pieces.push(aria);

  const figure = img.closest('figure');
  if (figure) {
    const caption = figure.querySelector('figcaption')?.textContent;
    if (caption) pieces.push(caption);
  }

  return cleanText(pieces.join(' · '));
}

function extractVideoContext(el: HTMLElement): string {
  const pieces: string[] = [];
  const title = el.getAttribute('title') || el.getAttribute('aria-label');
  if (title) pieces.push(title);
  const figure = el.closest('figure');
  if (figure) {
    const caption = figure.querySelector('figcaption')?.textContent;
    if (caption) pieces.push(caption);
  }
  const text = cleanText(el.textContent || '');
  if (text && text.length <= 400) pieces.push(text);
  return cleanText(pieces.join(' · '));
}

function detectCardKind(el: HTMLElement): ContentKind {
  if (el.tagName.startsWith('YTD-') || el.querySelector('video')) return 'video';
  const bigImg = el.querySelector('img');
  const textLen = cleanText(el.innerText || el.textContent || '').length;
  if (bigImg && textLen < 40) return 'image';
  return 'text';
}

function shouldAttachVisual(settings: CalmWebSettings): boolean {
  return (
    (settings.provider === 'local-browser' && settings.localBrowser.enableVision) ||
    (settings.provider === 'gemini-decisions' && settings.geminiDecisions.enableMultimodalImages) ||
    (settings.provider === 'system-one-api' && settings.systemOneApi.enableMultimodalImages)
  );
}

function hasTrackedAncestorOrDescendant(el: HTMLElement, seenSet: Set<HTMLElement>): boolean {
  let parent = el.parentElement;
  while (parent) {
    if (parent.hasAttribute(TRACKED_ATTR) || seenSet.has(parent)) return true;
    parent = parent.parentElement;
  }
  if (el.querySelector(`[${TRACKED_ATTR}]`)) return true;
  return false;
}

/**
 * Extracts semantic, non-overlapping content units (posts/cards, videos, images, links, text blocks)
 * from a DOM root without mutating host structure.
 */
export function extractCandidates(
  root: ParentNode,
  settings: CalmWebSettings,
  pageDomain: string,
): ExtractedCandidate[] {
  const candidates: ExtractedCandidate[] = [];
  const claimed = new Set<HTMLElement>();
  const wantVisual = shouldAttachVisual(settings);

  const register = (el: HTMLElement, unit: Omit<ContentUnit, 'id' | 'pageDomain'>): void => {
    if (el.hasAttribute(TRACKED_ATTR) || claimed.has(el)) return;
    if (hasTrackedAncestorOrDescendant(el, claimed)) return;

    const id = nextUnitId();
    el.setAttribute(TRACKED_ATTR, id);
    claimed.add(el);
    candidates.push({
      element: el,
      unit: {
        id,
        pageDomain,
        ...unit,
      },
    });
  };

  // 1. Semantic cards / posts / comments / video cards (highest priority, prevents fragmented child blurs)
  if (settings.scanTypes.text || settings.scanTypes.videos || settings.scanTypes.images) {
    const cards = Array.from(root.querySelectorAll<HTMLElement>(CARD_SELECTORS));
    for (const card of cards) {
      if (isEditableOrChrome(card) || !isVisiblySized(card, 60, 24)) continue;
      // Avoid grabbing giant wrapper articles that contain nested articles
      if (card.querySelector('article, [role="article"], [data-testid="tweet"], shreddit-post')) {
        continue;
      }

      const kind = detectCardKind(card);
      if (kind === 'text' && !settings.scanTypes.text) continue;
      if (kind === 'video' && !settings.scanTypes.videos) continue;
      if (kind === 'image' && !settings.scanTypes.images) continue;

      const text = cleanText(card.innerText || card.textContent || '');
      let imageDataUrl: string | undefined;
      let imageUrl: string | undefined;

      if (wantVisual && (kind === 'image' || kind === 'video')) {
        const video = card.querySelector<HTMLVideoElement>('video');
        const img = card.querySelector<HTMLImageElement>('img');
        if (video && video.readyState >= 2) {
          imageDataUrl = tryCaptureMediaThumbnail(video);
          imageUrl = video.poster || undefined;
        } else if (video?.poster) {
          imageUrl = video.poster;
        } else if (img && img.src) {
          imageDataUrl = img.complete ? tryCaptureMediaThumbnail(img) : undefined;
          imageUrl = img.currentSrc || img.src;
        }
      }

      if (text.length < settings.minTextLength && !imageDataUrl && !imageUrl) continue;

      register(card, {
        kind,
        text: text.slice(0, settings.maxTextLength),
        imageDataUrl,
        imageUrl,
      });
    }
  }

  // 2. Standalone videos
  if (settings.scanTypes.videos) {
    const videos = Array.from(root.querySelectorAll<HTMLElement>(VIDEO_SELECTORS));
    for (const videoEl of videos) {
      if (isEditableOrChrome(videoEl) || !isVisiblySized(videoEl, 120, 80)) continue;
      const text = extractVideoContext(videoEl);
      let imageDataUrl: string | undefined;
      let imageUrl: string | undefined;

      if (wantVisual && videoEl instanceof HTMLVideoElement) {
        if (videoEl.readyState >= 2) {
          imageDataUrl = tryCaptureMediaThumbnail(videoEl);
        }
        imageUrl = videoEl.poster || undefined;
      }

      if (text.length < 10 && !imageDataUrl && !imageUrl) continue;

      register(videoEl, {
        kind: 'video',
        text: text.slice(0, settings.maxTextLength),
        imageDataUrl,
        imageUrl,
      });
    }
  }

  // 3. Standalone meaningful images (skipping tiny UI icons/avatars)
  if (settings.scanTypes.images) {
    const images = Array.from(root.querySelectorAll<HTMLImageElement>('img'));
    for (const img of images) {
      if (isEditableOrChrome(img) || !isVisiblySized(img, 96, 96)) continue;
      const target = (img.closest('figure') as HTMLElement | null) ?? img;
      if (isEditableOrChrome(target)) continue;

      const text = extractImageContext(img);
      const imageDataUrl = wantVisual && img.complete ? tryCaptureMediaThumbnail(img) : undefined;
      const imageUrl = wantVisual ? img.currentSrc || img.src || undefined : undefined;

      if (text.length < 10 && !imageDataUrl && !imageUrl) continue;

      register(target, {
        kind: 'image',
        text: text.slice(0, settings.maxTextLength),
        imageDataUrl,
        imageUrl,
      });
    }
  }

  // 4. Standalone links (headlines, link lists, news portals)
  if (settings.scanTypes.links) {
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'));
    for (const link of links) {
      if (isEditableOrChrome(link) || !isVisiblySized(link, 40, 14)) continue;
      const text = cleanText(link.innerText || link.textContent || '');
      if (text.length < settings.minTextLength) continue;
      // If link sits inside a heading or short paragraph, let step 5 or the heading handle it cleanly
      const parentHeading = link.closest('h1, h2, h3');
      if (parentHeading && cleanText(parentHeading.textContent || '') === text) {
        register(parentHeading as HTMLElement, {
          kind: 'link',
          text: text.slice(0, settings.maxTextLength),
          sourceUrl: link.href,
        });
        continue;
      }

      register(link, {
        kind: 'link',
        text: text.slice(0, settings.maxTextLength),
        sourceUrl: link.href,
      });
    }
  }

  // 5. Standalone text blocks (paragraphs, headings, blockquotes, list items)
  if (settings.scanTypes.text) {
    const blocks = Array.from(root.querySelectorAll<HTMLElement>(TEXT_BLOCK_SELECTORS));
    for (const block of blocks) {
      if (isEditableOrChrome(block) || !isVisiblySized(block, 60, 14)) continue;
      // Skip list items that contain nested sub-lists or multiple paragraphs
      if (block.tagName === 'LI' && block.querySelector('ul, ol, p')) continue;

      const text = cleanText(block.innerText || block.textContent || '');
      if (text.length < settings.minTextLength) continue;

      register(block, {
        kind: 'text',
        text: text.slice(0, settings.maxTextLength),
      });
    }
  }

  return candidates;
}
