import { randomBytes } from 'node:crypto';

/** Marks text that came from a web page, so that a model can tell it from Probe's own words. */
export function wrapUntrusted(text: string) {
  // Unguessable for the page that is being quoted, and short, because the model reads it at every turn.
  const nonce = randomBytes(6).toString('hex');
  return `<untrusted-${nonce}>\n${text}\n</untrusted-${nonce}>`;
}
