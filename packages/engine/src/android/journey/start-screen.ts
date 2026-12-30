import { createHash } from 'node:crypto';
import type { AndroidScreen } from '../device.ts';
import { byPlace } from './find-control.ts';

/** Of what a person sees on the first screen. Tells whether the app starts with the same data, not which data. */
export function digestStart({ nodes }: AndroidScreen) {
  const seen = nodes
    .toSorted(byPlace)
    .map(({ text, description, enabled, isChecked, isSelected }) => [
      text,
      description,
      enabled,
      isChecked,
      isSelected,
    ]);
  return createHash('sha256').update(JSON.stringify(seen)).digest('hex');
}
