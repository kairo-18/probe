import http from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import type { Duplex } from 'node:stream';
// @ts-expect-error plain JavaScript fixture
import { startSkerry } from '../../fixtures/skerry/server.mjs';

/** Where the sample site seems to be. Each copy of Probe has one of its own behind it. */
export const SAMPLE_ORIGIN = 'http://localhost:3000';

/** The sample site, and a proxy that leads its address there and refuses every other. */
export async function startSampleSite() {
  const { url }: { url: string } = await startSkerry({ port: 0 });
  const proxy = http.createServer((_request, response) => response.writeHead(502).end());
  proxy.on('connect', (request, socket) => tunnel(request.url!, socket, Number(new URL(url).port)));
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const { port } = proxy.address() as AddressInfo;
  // The process ends with the engine, not with its servers.
  proxy.unref();
  return { url, proxyUrl: `http://127.0.0.1:${port}` };
}

/** Playwright asks for a tunnel to every address, also without TLS. */
function tunnel(wantedHost: string, client: Duplex, sitePort: number) {
  client.on('error', () => {});
  if (wantedHost !== new URL(SAMPLE_ORIGIN).host) return client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  const site = connect(sitePort, '127.0.0.1', () => {
    client.write('HTTP/1.1 200 Connection established\r\n\r\n');
    client.pipe(site).pipe(client);
  });
  site.on('error', () => client.destroy());
}
