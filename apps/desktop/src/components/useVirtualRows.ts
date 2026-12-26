import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findLastRows, findVisibleRows, sumHeights, type VisibleRows } from '../lib/visible-rows.ts';

/** Scrolled at most this far from the end still counts as being at the end. */
const END_TOLERANCE = 24;
/** Smaller scroll distances do not render again: the overscan covers them. */
const MIN_SCROLL_CHANGE = 80;

export interface VirtualRowsOptions<Row> {
  rows: readonly Row[];
  keyOf: (row: Row) => string;
  /** Height assumed for a row until it was measured. */
  estimatedHeight: number;
  /** Keeps the end in view until the user scrolls up. */
  follow?: boolean;
  /** When this changes, the list follows its end again. */
  resetKey?: string;
  /** Row that is kept in view, e.g. during playback. */
  focusIndex?: number;
}

/**
 * Renders only the rows in view, for rows of any height. Rows carry `data-vi={index}`; heights are measured after
 * they render, and scrolling is corrected for rows above the view.
 */
export function useVirtualRows<Row>(
  options: VirtualRowsOptions<Row>,
): VisibleRows & { containerRef: RefObject<HTMLDivElement> } {
  const { rows, keyOf, estimatedHeight, follow = false, resetKey = '', focusIndex } = options;
  const containerRef = useRef<HTMLDivElement>(null);
  const measuredHeights = useRef(new Map<string, number>());
  const isAtEnd = useRef(true);
  const lastResetKey = useRef<string | null>(null);
  const [view, setView] = useState({ scrollTop: 0, height: 900 });
  const [, renderMeasured] = useState(0);

  // `keyOf` is expected to do the same thing on every render.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const keys = useMemo(() => rows.map(keyOf), [rows]);
  const heightOf = (index: number) => measuredHeights.current.get(keys[index]!) ?? estimatedHeight;
  let visible = findVisibleRows(keys.length, heightOf, view.scrollTop, view.height);
  // When following, the newest rows are the ones on screen, whatever the last known position says.
  if (follow && isAtEnd.current && visible.end < keys.length)
    visible = findLastRows(keys.length, heightOf, view.height);

  const scrollToEnd = useCallback(() => {
    const container = containerRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, []);

  /** Stores the real heights and returns how far the rows above the view moved the content. */
  const measureRows = (container: HTMLElement) => {
    let hasChanged = false;
    let shift = 0;
    let top = visible.heightBefore;
    for (const row of container.querySelectorAll<HTMLElement>('[data-vi]')) {
      const key = keys[Number(row.dataset.vi)];
      if (key === undefined) continue;
      const previousHeight = measuredHeights.current.get(key) ?? estimatedHeight;
      const { height } = row.getBoundingClientRect();
      if (Math.abs(previousHeight - height) > 0.5) {
        measuredHeights.current.set(key, height);
        hasChanged = true;
        if (top < container.scrollTop) shift += height - previousHeight;
      }
      top += previousHeight;
    }
    return { hasChanged, shift };
  };

  // Runs after every render to measure new rows; it only sets state when a height changed, so it settles.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      isAtEnd.current = true;
    }
    const { hasChanged, shift } = measureRows(container);
    if (follow && isAtEnd.current) scrollToEnd();
    else if (shift) container.scrollTop += shift;
    if (hasChanged) renderMeasured((count) => count + 1);
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const readView = () => {
      const { scrollTop, clientHeight } = container;
      setView((previous) => {
        const hasMoved = Math.abs(previous.scrollTop - scrollTop) > MIN_SCROLL_CHANGE;
        return hasMoved || previous.height !== clientHeight ? { scrollTop, height: clientHeight } : previous;
      });
    };
    const handleScroll = () => {
      isAtEnd.current = container.scrollHeight - container.scrollTop - container.clientHeight < END_TOLERANCE;
      readView();
    };
    const observer = new ResizeObserver(() => {
      if (follow && isAtEnd.current) scrollToEnd();
      readView();
    });
    container.addEventListener('scroll', handleScroll, { passive: true });
    observer.observe(container);
    return () => {
      container.removeEventListener('scroll', handleScroll);
      observer.disconnect();
    };
  }, [follow, scrollToEnd]);

  // Keep the current row in view during playback.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || focusIndex === undefined || focusIndex < 0) return;
    const top = sumHeights(heightOf, 0, focusIndex);
    const { scrollTop, clientHeight } = container;
    const isInView = top >= scrollTop + 20 && top <= scrollTop + clientHeight - 60;
    if (!isInView) container.scrollTop = top - clientHeight / 2;
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIndex, resetKey]);

  return { ...visible, containerRef: containerRef as RefObject<HTMLDivElement> };
}
