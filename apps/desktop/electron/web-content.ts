import { net, protocol } from 'electron';
import { statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ORIGIN, matchesOrigin } from './app-origin.ts';

const WEB_ROOT = path.join(__dirname, '../dist');
const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: http://127.0.0.1:*; connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'";

/** Has to run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'probe-app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

/** Serves the built UI at probe-app://app, and nothing outside its folder. */
export function serveWebContent(): void {
  protocol.handle('probe-app', async (request) => {
    const parsed = URL.parse(request.url);
    if (!parsed || !matchesOrigin(parsed, APP_ORIGIN)) return new Response('Not found', { status: 404 });
    let requestedPath: string;
    try {
      requestedPath = decodeURIComponent(parsed.pathname);
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    const file = path.join(WEB_ROOT, requestedPath === '/' ? 'index.html' : requestedPath);
    if (!file.startsWith(WEB_ROOT + path.sep) || !statSync(file, { throwIfNoEntry: false })?.isFile())
      return new Response('Not found', { status: 404 });
    const response = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(response.headers);
    headers.set('content-security-policy', CONTENT_SECURITY_POLICY);
    return new Response(response.body, { status: response.status, headers });
  });
}
