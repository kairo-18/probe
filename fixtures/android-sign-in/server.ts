// The disposable server of this fixture, with two made-up accounts.
//   node fixtures/android-sign-in/server.ts --port 4100 [--once]
// With --once a refresh token works a single time, and using it again ends the sign-in, as RFC 9700 recommends.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { json } from 'node:stream/consumers';
import { parseArgs } from 'node:util';

export const ACCOUNTS = [
  { name: 'ana', password: 'made-up-4711', email: 'ana@example.test' },
  { name: 'ben', password: 'made-up-4712', email: 'ben@example.test' },
];

export async function startAccountServer({ port = 0, worksOnce = false } = {}) {
  /** Email by refresh token. */
  const signIns = new Map<string, string>();
  const used = new Map<string, string>();
  const refreshes: string[] = [];
  const issued: string[] = [];
  const issue = (email: string) => {
    const refreshToken = randomUUID();
    signIns.set(refreshToken, email);
    issued.push(refreshToken);
    return { refreshToken, email };
  };
  const endAll = (email: string) => {
    for (const [token, owner] of signIns) if (owner === email) signIns.delete(token);
  };
  const refresh = (token: string) => {
    const email = signIns.get(token);
    if (!email) {
      const victim = used.get(token);
      if (victim) endAll(victim);
      return null;
    }
    refreshes.push(email);
    if (!worksOnce) return { refreshToken: token, email };
    signIns.delete(token);
    used.set(token, email);
    return issue(email);
  };
  const server = createServer(async (request, response) => {
    const given = (await json(request).catch(() => ({}))) as Record<string, string>;
    const account = ACCOUNTS.find(({ name, password }) => name === given.name && password === given.password);
    const answer = request.url === '/refresh' ? refresh(given.refreshToken ?? '') : account && issue(account.email);
    response.writeHead(answer ? 200 : 401).end(JSON.stringify(answer ?? {}));
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: (server.address() as AddressInfo).port,
    /** Whose token was refreshed, in order. */
    refreshes,
    /** Every token it ever gave out. */
    issued,
    /** As when the server forgets everybody. */
    endAllSignIns: () => signIns.clear(),
    close: () => server.close(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const { values } = parseArgs({
    options: { port: { type: 'string', default: '4100' }, once: { type: 'boolean', default: false } },
  });
  const { port } = await startAccountServer({ port: Number(values.port), worksOnce: values.once });
  console.log(`Accounts on port ${port}: ${ACCOUNTS.map(({ name, password }) => `${name} / ${password}`).join(', ')}`);
}
