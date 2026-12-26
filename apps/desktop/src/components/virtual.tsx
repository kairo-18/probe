import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const OVERSCAN = 500;

/**
 * Windowing for rows of any height. Rows carry `data-vi={index}`; heights are measured after they render and
 * scrolling is corrected for rows above the view. `follow` keeps the end in view until the user scrolls up.
 */
export function useVirtual({ keys, estimate, follow = false, resetKey = '', focusIndex }: { keys: readonly string[]; estimate: number; follow?: boolean; resetKey?: string; focusIndex?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const heights = useRef(new Map<string, number>());
  const stick = useRef(true);
  const reset = useRef<string | null>(null);
  const [view, setView] = useState({ top: 0, h: 900 });
  const [, remeasured] = useState(0);

  const h = (i: number) => heights.current.get(keys[i]!) ?? estimate;
  let first = 0, before = 0;
  const from = view.top - OVERSCAN, to = view.top + view.h + OVERSCAN;
  while (first < keys.length && before + h(first) < from) before += h(first++);
  let last = first, y = before;
  while (last < keys.length && y < to) y += h(last++);
  // When following, the newest rows are the ones on screen, whatever the last known position says.
  if (follow && stick.current && last < keys.length) {
    last = keys.length;
    let tail = 0; first = last;
    while (first > 0 && tail < view.h + OVERSCAN) tail += h(--first);
    before = 0; for (let i = 0; i < first; i++) before += h(i);
  }
  let after = 0;
  for (let i = last; i < keys.length; i++) after += h(i);

  const toEnd = useCallback(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, []);

  // Runs after every render to measure new rows; it only sets state when a height changed, so it settles.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (reset.current !== resetKey) { reset.current = resetKey; stick.current = true; }
    let shift = 0, changed = false, top = before;
    for (const row of el.querySelectorAll<HTMLElement>('[data-vi]')) {
      const key = keys[Number(row.dataset.vi)];
      if (key === undefined) continue;
      const was = heights.current.get(key) ?? estimate, is = row.getBoundingClientRect().height;
      if (Math.abs(was - is) > 0.5) { heights.current.set(key, is); changed = true; if (top < el.scrollTop) shift += is - was; }
      top += was;
    }
    if (follow && stick.current) toEnd(); else if (shift) el.scrollTop += shift;
    if (changed) remeasured((n) => n + 1);
  });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setView((v) => (Math.abs(v.top - el.scrollTop) > 80 || v.h !== el.clientHeight ? { top: el.scrollTop, h: el.clientHeight } : v));
    const onScroll = () => { stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; read(); };
    const ro = new ResizeObserver(() => { if (follow && stick.current) toEnd(); read(); });
    el.addEventListener('scroll', onScroll, { passive: true });
    ro.observe(el);
    return () => { el.removeEventListener('scroll', onScroll); ro.disconnect(); };
  }, [follow, toEnd]);

  // Keep the current row in view during playback.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || focusIndex === undefined || focusIndex < 0) return;
    let top = 0;
    for (let i = 0; i < focusIndex; i++) top += h(i);
    if (top < el.scrollTop + 20 || top > el.scrollTop + el.clientHeight - 60) el.scrollTop = top - el.clientHeight / 2;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIndex, resetKey]);

  return { box: box as RefObject<HTMLDivElement>, first, last, before, after };
}
export const range = (a: number, b: number): number[] => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);
