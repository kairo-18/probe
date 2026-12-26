const HASH_ROUTE = /^#!?\/./;

/** Path of a page, with the route of apps that keep it behind "#/". */
export function pagePath(url: string) {
  const { pathname, hash } = new URL(url);
  return pathname + (HASH_ROUTE.test(hash) ? hash : '');
}

/** Identity of a page: no query, no plain anchor, ID-like segments collapsed. */
export function routeKey(path: string) {
  const [, basePath = '', hashRoute = ''] = path.match(/^([^?#]*)(?:\?[^#]*)?(#!?\/[^?#]+)?/) ?? [];
  return (basePath + hashRoute)
    .replace(/\/(?:\d+|[a-f0-9-]{12,}|[a-z]+[-_]\d+)(?=\/|$)/gi, '/:id')
    .replace(/\/[A-Z0-9]+(?:[-_][A-Z0-9]+)+(?=\/|$)/g, '/:id');
}
