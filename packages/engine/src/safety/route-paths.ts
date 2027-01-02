import { posix } from 'node:path';

const DESTRUCTIVE_PATH_PATTERN =
  /(?:^|\/)(?:log-?out|sign-?out|delete|remove|destroy|cancel|reset|revoke|unsubscribe|deactivate|purge|pay)(?:\/|$|\?|#)/i;
const INVALID_PERCENT_ESCAPE = /%(?![0-9a-f]{2})/i;
const CONTROL_CHARS = /\p{Cc}/u;

/**
 * Normalizes a route path or URL consistently across ScopeGuard and read-only checks:
 * decodes percent escapes, collapses slashes/backslashes, resolves dot segments, lowercases,
 * and strips trailing slashes. Returns null when the URL or percent encoding is malformed.
 */
export function normalizeComparablePath(routeOrUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(routeOrUrl, 'http://site');
  } catch {
    return null;
  }
  return decodeAndResolvePath(parsed.pathname);
}

/** True when a route path or URL matches a blocked path, or cannot be safely normalized when blocked paths are set. */
export function isBlockedRoutePath(routeOrUrl: string, blockedPaths?: Iterable<string>) {
  if (!blockedPaths) return false;
  const blocked = normalizeBlockedPaths(blockedPaths);
  if (!blocked.size) return false;
  const normalized = normalizeComparablePath(routeOrUrl);
  return normalized === null || blocked.has(normalized);
}

/** Builds a normalized set of blocked paths for repeated O(1) checks in ScopeGuard. */
export function normalizeBlockedPaths(blockedPaths: Iterable<string>) {
  const normalized = new Set<string>();
  for (const entry of blockedPaths) {
    const path = normalizeComparablePath(entry);
    if (path !== null) normalized.add(path);
  }
  return normalized;
}

/**
 * True when a route path or URL looks destructive or session-mutating (including encoded/dot-segment forms
 * and hash routes), or fails closed when the URL or its percent-encoding is malformed.
 */
export function isDestructiveRoutePath(routeOrUrl: string) {
  let parsed: URL;
  try {
    parsed = new URL(routeOrUrl, 'http://site');
  } catch {
    return true;
  }
  const normalizedPath = decodeAndResolvePath(parsed.pathname);
  if (normalizedPath === null || DESTRUCTIVE_PATH_PATTERN.test(normalizedPath)) return true;
  if (!parsed.hash) return false;
  const hashBody = parsed.hash.slice(1).replace(/^!/, '').split('?', 1)[0] ?? '';
  if (!hashBody) return false;
  const normalizedHash = decodeAndResolvePath(hashBody);
  return normalizedHash === null || DESTRUCTIVE_PATH_PATTERN.test(normalizedHash);
}

function decodeAndResolvePath(rawPath: string): string | null {
  if (INVALID_PERCENT_ESCAPE.test(rawPath)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (CONTROL_CHARS.test(decoded)) return null;
  // Decoded '?' and '#' are path data. Re-parsing as a URL would discard later segments.
  const resolved = posix.normalize('/' + decoded.replaceAll('\\', '/'));
  return resolved.toLowerCase().replace(/\/+$/, '') || '/';
}
