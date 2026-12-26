import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';

export async function startMarket({ fixed }) {
  const template = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const html = template.replace(/FIXED\((M\d+)\)/g, (_, id) => String(fixed === 'all' || fixed.includes(id)));
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      return closed;
    },
  };
}
