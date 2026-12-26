import { isIP } from 'node:net';
import type { BrowserContext } from 'playwright-core';

/** Cookies, local storage and IndexedDB: what makes a browser signed in. */
export type BrowserState = Awaited<ReturnType<BrowserContext['storageState']>>;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MIN_COOKIE_SECRET_LENGTH = 16;
/** Long enough to leave ordinary settings and names in storage alone. */
const TOKEN = /[\w.+/=~-]{32,}/g;

export async function readBrowserState(context: BrowserContext): Promise<BrowserState> {
  // Some apps, such as those on Firebase, keep the sign-in in IndexedDB. Not every database can be copied.
  return context.storageState({ indexedDB: true }).catch(() => context.storageState());
}

/** Leaves out what other sites stored, such as the identity provider that the user signed in with. */
export function keepStateOfSite({ cookies, origins }: BrowserState, siteUrl: string): BrowserState {
  const { origin, hostname } = new URL(siteUrl);
  return {
    cookies: cookies.filter((cookie) => isSameSite(cookie.domain.replace(/^\./, ''), hostname)),
    origins: origins.filter((stored) => stored.origin === origin),
  };
}

/** The app's API is often on a sibling host: app.example.com and api.example.com. */
function isSameSite(cookieHost: string, siteHost: string) {
  if (cookieHost === siteHost) return true;
  if (isIP(siteHost.replace(/^\[|\]$/g, ''))) return false;
  const site = siteHost.split('.').slice(-2).join('.');
  return site.includes('.') && (cookieHost === site || cookieHost.endsWith('.' + site));
}

/** Session tokens in the state. They must not show up in a recording. */
export function findTokens({ cookies, origins }: BrowserState) {
  const cookieValues = cookies
    .map((cookie) => cookie.value)
    .filter((value) => value.length >= MIN_COOKIE_SECRET_LENGTH);
  const storedValues = origins.flatMap(({ localStorage }) => localStorage.map((item) => item.value));
  // An ID is often part of a page address, which a replay needs.
  const storedTokens = storedValues.flatMap((value) => value.match(TOKEN) ?? []).filter((token) => !UUID.test(token));
  return [...cookieValues, ...storedTokens];
}
