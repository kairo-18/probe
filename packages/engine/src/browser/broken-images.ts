import type { Page } from 'playwright-core';
import type { BugCheck, Locator } from '@probe/contract';
import { locate } from './elements.ts';

type BrokenImageCheck = Extract<BugCheck, { type: 'brokenImage' }>;

const MAX_BROKEN_IMAGES = 10;
const LAZY_VIEWPORT_MARGIN_PX = 64;

/** A settled visible <img> whose source failed to load. */
export interface BrokenImageInfo {
  /** Pathname or data-URI scheme only, without query parameters or tokens. */
  srcPath: string;
  alt: string;
  width: number;
  height: number;
}

interface RawBrokenImage {
  src: string;
  alt: string;
  width: number;
  height: number;
}

/** Finds settled, visible broken images on the page, excluding off-screen unloaded lazy images. */
export async function findBrokenImages(page: Page, options?: { target?: Locator; srcIncludes?: string }) {
  const candidates = options?.target
    ? await inspectLocatorImages(page, options.target)
    : await inspectDocumentImages(page);
  const filter = options?.srcIncludes;
  const matched = filter ? candidates.filter((image) => matchesSource(image.src, filter)) : candidates;
  return matched.slice(0, MAX_BROKEN_IMAGES).map(toBrokenImageInfo);
}

/** Evaluates a `brokenImage` BugCheck deterministically against the live or replayed page. */
export async function hasBrokenImage(page: Page, check: BrokenImageCheck) {
  const found = await findBrokenImages(page, { target: check.target, srcIncludes: check.srcIncludes });
  return found.length > 0;
}

/** Strips origin, query parameters and fragments so signed URLs or tokens never leak into evidence. */
export function sanitizeImageSrc(rawSrc: string) {
  const trimmed = rawSrc.trim();
  if (!trimmed) return '';
  if (/^data:/i.test(trimmed)) {
    const header = trimmed.split(',', 1)[0] ?? 'data:';
    return header.slice(0, 48);
  }
  try {
    const parsed = new URL(trimmed, 'http://localhost');
    return (parsed.pathname || '/').slice(0, 140);
  } catch {
    return trimmed.split(/[?#]/, 1)[0]!.slice(0, 140);
  }
}

function matchesSource(rawSrc: string, needle: string) {
  const sanitized = sanitizeImageSrc(rawSrc);
  return sanitized.includes(needle) || rawSrc.includes(needle);
}

function toBrokenImageInfo({ src, alt, width, height }: RawBrokenImage): BrokenImageInfo {
  return {
    srcPath: sanitizeImageSrc(src),
    alt: alt.trim().slice(0, 80),
    width: Math.round(width),
    height: Math.round(height),
  };
}

async function inspectLocatorImages(page: Page, target: Locator): Promise<RawBrokenImage[]> {
  return locate(page, target)
    .evaluateAll(collectBrokenImageNodes, LAZY_VIEWPORT_MARGIN_PX)
    .catch(() => []);
}

async function inspectDocumentImages(page: Page): Promise<RawBrokenImage[]> {
  return page
    .locator('img')
    .evaluateAll(collectBrokenImageNodes, LAZY_VIEWPORT_MARGIN_PX)
    .catch(() => []);
}

/** Browser-context evaluator: returns settled, visible broken <img> nodes with non-empty src. */
function collectBrokenImageNodes(nodes: Element[], lazyMarginPx: number): RawBrokenImage[] {
  const results: RawBrokenImage[] = [];
  for (const node of nodes) {
    if (!(node instanceof HTMLImageElement)) continue;
    const rawSrc = (node.currentSrc || node.getAttribute('src') || '').trim();
    if (!rawSrc || !node.complete || node.naturalWidth > 0) continue;
    if (!isElementVisible(node)) continue;
    const rect = node.getBoundingClientRect();
    if (isOffscreenLazyImage(node, rect, lazyMarginPx)) continue;
    results.push({ src: rawSrc, alt: node.alt || '', width: rect.width, height: rect.height });
  }
  return results;

  function isElementVisible(element: Element) {
    for (let current: Element | null = element; current; current = current.parentElement) {
      if (current instanceof HTMLElement && current.hidden) return false;
      if (current.hasAttribute('inert') || current.getAttribute('aria-hidden') === 'true') return false;
      const style = getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (Number.parseFloat(style.opacity) === 0) return false;
      if (current !== element && isCollapsedClipContainer(current, style)) return false;
    }
    return true;
  }

  function isCollapsedClipContainer(container: Element, style: CSSStyleDeclaration) {
    const clips = /(hidden|clip)/.test(style.overflowX) || /(hidden|clip)/.test(style.overflowY);
    if (!clips) return false;
    const box = container.getBoundingClientRect();
    return box.width === 0 || box.height === 0;
  }

  function isOffscreenLazyImage(img: HTMLImageElement, rect: DOMRect, marginPx: number) {
    const isLazy = (img.getAttribute('loading') || '').toLowerCase() === 'lazy';
    if (!isLazy) return false;
    const belowViewport = rect.top > window.innerHeight + marginPx;
    const aboveViewport = rect.bottom < -marginPx;
    const rightOfViewport = rect.left > window.innerWidth + marginPx;
    const leftOfViewport = rect.right < -marginPx;
    return belowViewport || aboveViewport || rightOfViewport || leftOfViewport;
  }
}
