/** Marks text that came from a web page, so that a model can tell it from Probe's own words. */
export function wrapUntrusted(text: string) {
  const nonce = crypto.randomUUID();
  return `<untrusted-${nonce}>\n${text}\n</untrusted-${nonce}>`;
}
