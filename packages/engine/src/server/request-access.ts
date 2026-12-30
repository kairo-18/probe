import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/** Requests without an origin come from programs. From a browser, only Probe's own pages may call. */
export function isOriginAllowed(request: IncomingMessage) {
  const { origin } = request.headers;
  return !origin || origin === 'probe-app://app' || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
}

/** Constant-time token comparison to avoid timing side channels. */
export function matchesSecret(candidate: string | null | undefined, expected: string) {
  if (!candidate) return false;
  const candidateBytes = Buffer.from(candidate);
  const expectedBytes = Buffer.from(expected);
  return candidateBytes.length === expectedBytes.length && timingSafeEqual(candidateBytes, expectedBytes);
}

/** The token goes in a header. Images and sockets cannot set one, so they may use the query. */
export function isAuthorized(request: IncomingMessage, url: URL, token: string) {
  if (matchesSecret(request.headers.authorization, 'Bearer ' + token)) return true;
  return url.pathname !== '/rpc' && matchesSecret(url.searchParams.get('token'), token);
}
