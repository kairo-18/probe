import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { AndroidScreen } from '../device.ts';
import { byPlace } from './find-control.ts';

/** The digest is stored, and an address could be guessed from it. So its part of it only holds until Probe closes. */
const key = randomBytes(32);
const seal = (text: string) => createHmac('sha256', key).update(text).digest('hex');

/** Of what a person sees on the first screen. Tells whether the app starts with the same data, not which data. */
export function digestStart({ nodes }: AndroidScreen) {
  const seen = nodes
    .toSorted(byPlace)
    .map(({ text, description, enabled, isChecked, isSelected, hiddenText }) => [
      text,
      description,
      enabled,
      isChecked,
      isSelected,
      ...(hiddenText === undefined ? [] : [seal(hiddenText)]),
    ]);
  return createHash('sha256').update(JSON.stringify(seen)).digest('hex');
}
