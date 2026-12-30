import { isIP } from 'node:net';
import type { BrowserContext } from 'playwright-core';

/** Cookies, local storage and IndexedDB: what makes a browser signed in. */
export type BrowserState = Awaited<ReturnType<BrowserContext['storageState']>>;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MIN_COOKIE_SECRET_LENGTH = 16;
/** Long enough to leave ordinary settings and names in storage alone. */
const TOKEN = /[\w.+/=~-]{32,}/g;

/** Common second-level labels under 2-letter ccTLDs (e.g., co.uk, com.au, co.jp). */
const CCTLD_SECOND_LEVEL = new Set([
  'ac',
  'co',
  'com',
  'ed',
  'edu',
  'go',
  'gob',
  'gov',
  'gr',
  'gv',
  'ind',
  'lg',
  'ltd',
  'me',
  'mil',
  'ne',
  'net',
  'nhs',
  'nic',
  'nom',
  'or',
  'org',
  'plc',
  'police',
  'res',
  'sch',
  'web',
]);

/** Shared multi-label hosting suffixes where sibling subdomains belong to unrelated sites. */
const SHARED_PUBLIC_SUFFIXES = new Set([
  'amazonaws.com',
  'appspot.com',
  'azurewebsites.net',
  'bitbucket.io',
  'blogspot.com',
  'cloudfunctions.net',
  'cloudfront.net',
  'codesandbox.io',
  'deno.dev',
  'eu.org',
  'firebaseapp.com',
  'fly.dev',
  'github.io',
  'gitlab.io',
  'glitch.me',
  'herokuapp.com',
  'hf.space',
  'koyeb.app',
  'localtunnel.me',
  'myshopify.com',
  'netlify.app',
  'ngrok-free.app',
  'ngrok.io',
  'now.sh',
  'onrender.com',
  'pages.dev',
  'pantheonsite.io',
  'r2.dev',
  'railway.app',
  'replit.app',
  'replit.dev',
  'run.app',
  's3.amazonaws.com',
  'stackblitz.io',
  'streamlit.app',
  'supabase.co',
  'surge.sh',
  'trycloudflare.com',
  'tumblr.com',
  'up.railway.app',
  'vercel.app',
  'web.app',
  'wordpress.com',
  'workers.dev',
  'zeabur.app',
]);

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
function isSameSite(rawCookieHost: string, rawSiteHost: string) {
  const cookieHost = rawCookieHost.toLowerCase();
  const siteHost = rawSiteHost.toLowerCase();
  if (cookieHost === siteHost) return true;
  if (isIP(siteHost.replace(/^\[|\]$/g, ''))) return false;
  const site = registrableDomain(siteHost);
  return !!site && (cookieHost === site || cookieHost.endsWith('.' + site));
}

function registrableDomain(hostname: string) {
  const labels = hostname.split('.').filter(Boolean);
  if (labels.length < 2) return null;
  const suffixLabels = publicSuffixLabelCount(labels);
  if (labels.length <= suffixLabels) return null;
  return labels.slice(-(suffixLabels + 1)).join('.');
}

function publicSuffixLabelCount(labels: string[]) {
  for (let count = Math.min(3, labels.length); count >= 2; count--) {
    if (SHARED_PUBLIC_SUFFIXES.has(labels.slice(-count).join('.'))) return count;
  }
  const tld = labels.at(-1)!;
  const second = labels.at(-2)!;
  if (tld.length === 2 && CCTLD_SECOND_LEVEL.has(second)) return 2;
  return 1;
}

/** Session tokens in the state. They must not show up in a recording. */
export function findTokens({ cookies, origins }: BrowserState) {
  const cookieValues = cookies
    .map((cookie) => cookie.value)
    .filter((value) => value.length >= MIN_COOKIE_SECRET_LENGTH);
  const storedValues = origins.flatMap((origin) => [
    ...origin.localStorage.map((item) => item.value),
    ...collectStrings((origin as { indexedDB?: unknown }).indexedDB),
  ]);
  // An ID is often part of a page address, which a replay needs.
  const storedTokens = storedValues.flatMap((value) => value.match(TOKEN) ?? []).filter((token) => !UUID.test(token));
  return [...new Set([...cookieValues, ...storedTokens])];
}

function collectStrings(value: unknown, output: string[] = []): string[] {
  if (typeof value === 'string') output.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, output);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) collectStrings(item, output);
  return output;
}
