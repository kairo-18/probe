/** Rows are rendered this far beyond the edges, in pixels, so that scrolling does not show gaps. */
const OVERSCAN = 500;

export interface VisibleRows {
  first: number;
  /** One past the last. */
  end: number;
  /** Height of the rows that are left out above and below. */
  heightBefore: number;
  heightAfter: number;
}

/** The rows to render for a scroll position, when rows have different heights. */
export function findVisibleRows(
  count: number,
  heightOf: (index: number) => number,
  scrollTop: number,
  viewHeight: number,
): VisibleRows {
  let first = 0;
  let heightBefore = 0;
  while (first < count && heightBefore + heightOf(first) < scrollTop - OVERSCAN) heightBefore += heightOf(first++);

  let end = first;
  let bottom = heightBefore;
  while (end < count && bottom < scrollTop + viewHeight + OVERSCAN) bottom += heightOf(end++);
  return { first, end, heightBefore, heightAfter: sumHeights(heightOf, end, count) };
}

/** The rows to render when the end of the list is in view. */
export function findLastRows(count: number, heightOf: (index: number) => number, viewHeight: number): VisibleRows {
  let first = count;
  let height = 0;
  while (first > 0 && height < viewHeight + OVERSCAN) height += heightOf(--first);
  return { first, end: count, heightBefore: sumHeights(heightOf, 0, first), heightAfter: 0 };
}

export function sumHeights(heightOf: (index: number) => number, from: number, to: number): number {
  let total = 0;
  for (let index = from; index < to; index++) total += heightOf(index);
  return total;
}
