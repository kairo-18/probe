export const APP_ORIGIN = 'probe-app://app';

// Node reports the same "null" origin for every custom scheme.
export function matchesOrigin(url: URL, expected: string): boolean {
  if (url.username || url.password) return false;
  return expected === APP_ORIGIN
    ? url.protocol === 'probe-app:' && url.host === 'app'
    : url.protocol === 'http:' && url.origin === expected;
}
