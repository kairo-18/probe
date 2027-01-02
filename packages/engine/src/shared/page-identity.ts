const HASH_ROUTE = /^#!?\/./;

/** False for the empty page of a new tab and the browser's own error page. */
export function isAppPage(url: string) {
  return !/^(?:about|chrome|chrome-error|devtools):/.test(url);
}

/** Path of a page, with the route of apps that keep it behind "#/". */
export function pagePath(url: string) {
  const { protocol, pathname: fullPath, hash } = new URL(url);
  // A page of a desktop app can be a file. Where the app is installed is not part of its identity.
  const pathname = protocol === 'file:' ? fullPath.slice(fullPath.lastIndexOf('/')) : fullPath;
  return pathname + (HASH_ROUTE.test(hash) ? hash : '');
}

/** Identity of a page: no query, no plain anchor, ID-like segments collapsed. */
export function routeKey(path: string) {
  const [, basePath = '', hashRoute = ''] = path.match(/^([^?#]*)(?:\?[^#]*)?(#!?\/[^?#]+)?/) ?? [];
  return (basePath + hashRoute)
    .replace(/\/(?:\d+|[a-f0-9-]{12,}|[a-z]+[-_]\d+)(?=\/|$)/gi, '/:id')
    .replace(/\/[A-Z0-9]+(?:[-_][A-Z0-9]+)+(?=\/|$)/g, '/:id');
}
