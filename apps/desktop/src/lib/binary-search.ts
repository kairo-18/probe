/** Index of the last entry at or before `time` in a list ordered by time, or -1. */
export function lastIndexAtOrBefore(entries: readonly { t: number }[], time: number): number {
  let low = 0;
  let high = entries.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (entries[middle]!.t <= time) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}
