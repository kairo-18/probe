import type { Box } from '@probe/contract';

export interface Size {
  w: number;
  h: number;
}

/** How a page is scaled and placed in its container. */
export interface PageFit {
  scale: number;
  left: number;
  top: number;
}

/** Scale a page into its container. Centred, or against the top edge. */
export function fitPage(container: Size, page: Size, alignTop = false): PageFit {
  if (container.w <= 0 || container.h <= 0 || page.w <= 0 || page.h <= 0) return { scale: 0, left: 0, top: 0 };
  const scale = Math.min(container.w / page.w, container.h / page.h);
  return {
    scale,
    left: Math.round((container.w - page.w * scale) / 2),
    top: alignTop ? 0 : Math.round((container.h - page.h * scale) / 2),
  };
}

const BOX_PADDING = 6;
const EDGE_MARGIN = 6;
/** Width of a character of the tag's monospaced font, relative to its size. */
const CHARACTER_WIDTH = 0.62;

export interface Overlay {
  box: Box;
  border: number;
  cursor: { x: number; y: number; size: number };
  tag: { x: number; y: number; size: number };
}

export interface OverlayTarget {
  box: Box;
  tag: string;
  pointer?: { x: number; y: number } | null;
}

/** Everything drawn over the page, in page pixels, so that it keeps its size on screen at any scale. */
export function layoutOverlay({ box, tag, pointer }: OverlayTarget, page: Size, scale: number): Overlay {
  /** Page pixels per screen pixel. */
  const enlargement = 1 / Math.max(scale, 0.2);
  const cursorCenter = pointer ?? { x: box.x + box.w * 0.62, y: box.y + box.h * 0.6 };
  return {
    box: {
      x: box.x - BOX_PADDING,
      y: box.y - BOX_PADDING,
      w: box.w + BOX_PADDING * 2,
      h: box.h + BOX_PADDING * 2,
    },
    border: Math.max(2, 1.8 * enlargement),
    cursor: layoutCursor(cursorCenter, scale),
    tag: placeTag(box, tag, page, enlargement),
  };
}

/** The pointer on its own: where it rests while the tester has no target. */
export function layoutCursor(center: { x: number; y: number }, scale: number): Overlay['cursor'] {
  const size = Math.min(26 / Math.max(scale, 0.2), 90);
  return { x: center.x - size / 2, y: center.y - size / 2, size };
}

/** Below the box, or above it when there is no room, and always inside the page. */
function placeTag(box: Box, tag: string, page: Size, enlargement: number) {
  const size = Math.min(11.5 * enlargement, 40, (page.w - 16) / (tag.length * CHARACTER_WIDTH + 1.4));
  const width = tag.length * size * CHARACTER_WIDTH + size * 1.3;
  const boxBottom = box.y + box.h + BOX_PADDING;
  const fitsBelow = boxBottom + size * 2.2 <= page.h;
  const y = fitsBelow ? Math.min(boxBottom + EDGE_MARGIN, page.h - size * 2) : box.y - BOX_PADDING - size * 1.75;
  return {
    x: Math.max(EDGE_MARGIN, Math.min(box.x - BOX_PADDING, page.w - width - EDGE_MARGIN)),
    y: Math.max(EDGE_MARGIN, y),
    size,
  };
}
