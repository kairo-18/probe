import { createHash } from 'node:crypto';
import type { AndroidScreen } from '../device.ts';

/** Of what a person reads on the first screen. Tells whether the app starts with the same data, not which data. */
export function digestStart({ nodes }: AndroidScreen) {
  const texts = nodes.flatMap(({ text, description }) => [text, description]).filter(Boolean);
  return createHash('sha256').update(JSON.stringify(texts.toSorted())).digest('hex');
}
