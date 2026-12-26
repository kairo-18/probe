import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, accessSync, constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import type { HarnessId, HarnessInfo, ModelInfo, Usage, FixAgentInfo, Settings } from '@probe/contract';

export type Start = {
  model: ModelInfo;
  system: string;
  mcpUrl: string;
  mcpToken: string;
  title: string;
  signal: AbortSignal;
  onUsage(usage: Usage): void;
  idle(): void;
  fail(reason: string): void;
};
export interface HarnessSession {
  prompt(text: string): Promise<void>;
  steer(text: string): Promise<void>;
  abort(): Promise<void>;
  dispose(): Promise<void>;
}
export interface HarnessAdapter {
  id: HarnessId;
  detect(): Promise<HarnessInfo>;
  start(options: Start): Promise<HarnessSession>;
}

export function modelInfo(
  harness: HarnessId,
  providerId: string,
  modelId: string,
  label: string,
  vision: boolean,
  auth?: string,
): ModelInfo {
  const provider = providerId.toLowerCase();
  const billing = /^(ollama|lmstudio|llama\.cpp)$/.test(provider)
    ? 'local'
    : /[:-]free$/.test(modelId)
      ? 'free'
      : auth === 'oauth' || (auth && /^(opencode-go|zai-coding-plan)$/.test(provider))
        ? 'subscription'
        : auth === 'key' || auth === 'api_key' || auth === 'apiKey'
          ? 'api'
          : 'unknown';
  const blocked =
    /antigravity/.test(provider) ||
    (billing === 'subscription' && /anthropic|claude/.test(provider)) ||
    (harness === 'pi' && /zai-coding-plan/.test(provider));
  const policyNote = blocked
    ? 'Provider terms do not permit this route.'
    : /zai-coding-plan/.test(provider)
      ? 'Automated use may lead to a ban.'
      : /copilot|google/.test(provider) || billing === 'free'
        ? 'Check plan restrictions. Prompts may be reviewed.'
        : null;
  const billingLabel = {
    subscription: (provider === 'opencode-go' ? 'OpenCode Go' : providerId) + ' subscription',
    api: 'Your API key, billed per use',
    free: 'Free tier',
    local: 'Local model',
    unknown: 'Unknown billing, charges may apply',
  }[billing];
  return {
    ref: `${harness}:${providerId}/${modelId}`,
    harness,
    providerId,
    modelId,
    label,
    vision,
    billing,
    billingLabel,
    policy: blocked ? 'blocked' : policyNote ? 'caution' : 'ok',
    policyNote,
  };
}

export function executable(name: string) {
  for (const path of isAbsolute(name)
    ? [name]
    : (process.env.PATH || '')
        .split(':')
        .filter(isAbsolute)
        .map((d) => join(d, name))) {
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {}
  }
  return null;
}
export function fixAgents(paths: Settings['harnessPaths']): FixAgentInfo[] {
  return (['claude-code', 'codex', 'opencode', 'pi'] as const).map((id) => ({
    id,
    label: { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode', pi: 'PI' }[id],
    path: executable(id === 'claude-code' ? 'claude' : id === 'codex' ? id : paths[id] || id),
  }));
}

export async function terminate(child: ChildProcess) {
  if (!child.pid) return;
  const kill = (signal: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, signal);
    } catch {}
  };
  kill('SIGTERM');
  if (child.exitCode === null && !child.signalCode) {
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(450, undefined, { ref: false })]);
  }
  kill('SIGKILL');
}

const run = promisify(execFile);
function environment(path: string): NodeJS.ProcessEnv {
  const { HOME, PATH, LANG, TMPDIR, XDG_DATA_HOME } = process.env;
  return { HOME, PATH: dirname(path) + ':' + PATH, LANG, TMPDIR, XDG_DATA_HOME };
}

function launch(path: string, args: string[], cwd: string, extra: NodeJS.ProcessEnv, opts?: Start, shutdown?: AbortSignal) {
  const child = spawn(path, args, { cwd, detached: true, env: { ...environment(path), ...extra } });
  child.stderr.resume();
  child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8');
  const controller = new AbortController();
  const exit = (reason: string) => {
    if (controller.signal.aborted) return;
    controller.abort(new Error(reason));
    opts?.fail(reason);
  };
  child.once('error', (e) => exit(e.message));
  child.once('exit', (c) => exit('Harness exited (' + c + ')'));
  let stopping: Promise<void> | undefined;
  const stop = () => {
    controller.abort();
    return (stopping ??= terminate(child).finally(() => rmSync(cwd, { recursive: true, force: true })));
  };
  const parent = opts?.signal ?? shutdown;
  if (parent?.aborted) void stop();
  else parent?.addEventListener('abort', stop, { once: true });
  child.once('close', () => parent?.removeEventListener('abort', stop));
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]);
  return { child, stop, signal, running: controller.signal };
}

async function openCode(path: string, opts?: Start, shutdown?: AbortSignal) {
  const cwd = mkdtempSync(join(tmpdir(), 'probe-oc-'));
  const password = crypto.randomUUID();
  const agent = 'probe-tester';
  writeFileSync(
    join(cwd, 'opencode.json'),
    JSON.stringify({
      agents: {
        [agent]: {
          mode: 'primary',
          description: 'QA tester',
          system: opts?.system ?? 'Test',
          permissions: [
            { action: '*', resource: '*', effect: 'deny' },
            { action: 'probe_*', resource: '*', effect: 'allow' },
          ],
        },
      },
      mcp: opts && {
        servers: {
          probe: {
            type: 'remote',
            url: opts.mcpUrl,
            oauth: false,
            codemode: false,
            headers: { Authorization: 'Bearer {env:PROBE_TOK}' },
          },
        },
      },
    }),
  );
  const { child, stop, signal, running } = launch(
    path,
    ['serve', '--hostname', '127.0.0.1', '--port', '0'],
    cwd,
    { XDG_CONFIG_HOME: join(cwd, 'config'), OPENCODE_SERVER_PASSWORD: password, PROBE_TOK: opts?.mcpToken },
    opts,
    shutdown,
  );
  try {
    signal.throwIfAborted();
    const url = await new Promise<string>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      child.stdout.on('data', (chunk: string) => {
        const match = chunk.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) resolve(match[0]);
      });
    });
    const headers = { authorization: 'Basic ' + btoa('opencode:' + password), 'content-type': 'application/json' };
    const api = async (route: string, body?: unknown, method = body ? 'POST' : 'GET') => {
      const res = await fetch(url + '/api/' + route + '?location%5Bdirectory%5D=' + encodeURIComponent(cwd), {
        method,
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.any([running, AbortSignal.timeout(10000)]),
      });
      if (!res.ok) throw Error('OpenCode ' + route + ' returned ' + res.status);
      return res.status === 204 ? null : ((await res.json()) as { data: any }).data;
    };
    while (!(await api('agent')).some((a: { id: string }) => a.id === agent)) await sleep(200, undefined, { signal });
    const integrations: { id: string; connections: { method: string }[] }[] = await api('integration');
    const models: { providerID: string; id: string; name: string; capabilities: { input?: string[] } }[] =
      await api('model');
    const catalog = models.map((m) =>
      modelInfo(
        'opencode',
        m.providerID,
        m.id,
        m.name,
        !!m.capabilities.input?.includes('image'),
        integrations.find((i) => i.id === (m.providerID === 'opencode-go' ? 'opencode' : m.providerID))?.connections[0]
          ?.method,
      ),
    );
    if (!opts) {
      await stop();
      return catalog;
    }
    const { model } = opts;
    if (!catalog.some((m) => m.ref === model.ref && m.billing === model.billing))
      throw Error('Model or billing changed. Refresh models.');
    const session = await api('session', {
      agent,
      title: opts.title,
      model: { providerID: model.providerId, id: model.modelId },
      location: { directory: cwd },
    });
    const route = 'session/' + session.id;
    const events = await fetch(url + '/api/event', { headers, signal: running });
    if (!events.ok || !events.body) throw Error('OpenCode events unavailable');
    let interrupted: (() => void) | undefined;
    async function read() {
      let buffer = '';
      const decoder = new TextDecoder();
      for await (const chunk of events.body!) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const { type, data } = JSON.parse(line.slice(5));
          if (data?.sessionID !== session.id) continue;
          if (type === 'session.usage.updated')
            opts!.onUsage({
              inputTokens: data.tokens.input,
              outputTokens: data.tokens.output,
              cacheReadTokens: data.tokens.cache.read,
              costUsd: data.cost,
            });
          if (type === 'session.execution.failed') opts!.fail(data.error.type + ' ' + data.error.message);
          if (type === 'session.execution.succeeded') opts!.idle();
          if (type === 'session.execution.interrupted') interrupted?.();
        }
      }
      throw Error('OpenCode event stream closed');
    }
    void read().catch((e) => {
      if (!running.aborted) opts.fail(e.message);
    });
    const prompt = async (text: string) => {
      await api(route + '/prompt', { text, delivery: 'steer' });
    };
    return {
      prompt,
      steer: prompt,
      abort: async () => {
        const done = new Promise<void>((resolve) => {
          interrupted = resolve;
        });
        await api(route + '/interrupt', {});
        await Promise.race([done, sleep(600)]);
      },
      dispose: async () => {
        await Promise.race([api(route, undefined, 'DELETE').catch(() => {}), sleep(350, undefined, { ref: false })]);
        await stop();
      },
    } satisfies HarnessSession;
  } catch (e) {
    await stop();
    throw e;
  }
}

async function pi(path: string, opts?: Start, shutdown?: AbortSignal) {
  const cwd = mkdtempSync(join(tmpdir(), 'probe-pi-'));
  const args = [
    '--mode',
    'rpc',
    '--no-session',
    '--no-extensions',
    '--no-skills',
    '--no-context-files',
    '--no-prompt-templates',
    '--no-themes',
    '--no-approve',
    '--no-builtin-tools',
  ];
  if (opts) {
    const file = join(cwd, 'probe.ts');
    writeFileSync(
      file,
      `export default function(pi) { pi.registerMcpServer("probe", {url:${JSON.stringify(opts.mcpUrl)}, headers:{Authorization:"Bearer \${PROBE_TOK}"}, exposure:"direct"}) }`,
    );
    args.push(
      '-e',
      'builtin:mcp',
      '-e',
      file,
      '--tools',
      'mcp__probe__*',
      '--provider',
      opts.model.providerId,
      '--model',
      opts.model.modelId,
      '--thinking',
      'low',
      '--system-prompt',
      opts.system,
    );
  } else args.push('--no-mcp');
  const { child, stop, signal, running } = launch(path, args, cwd, { PROBE_TOK: opts?.mcpToken }, opts, shutdown);
  const pending = new Map<string, { resolve: (data: any) => void; reject: (e: Error) => void }>();
  const rpc = (type: string, message?: string) =>
    new Promise<any>((resolve, reject) => {
      running.throwIfAborted();
      const id = crypto.randomUUID();
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ id, type, message }) + '\n');
    });
  const cancel = () => {
    for (const p of pending.values()) p.reject(Error('PI stopped or timed out'));
    pending.clear();
  };
  running.addEventListener('abort', cancel);
  signal.addEventListener('abort', cancel, { once: true });
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 };
  let buffer = '';
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (e.type === 'response') {
        const p = pending.get(e.id);
        if (e.success) p?.resolve(e.data);
        else p?.reject(Error(e.error));
        pending.delete(e.id);
      }
      if (e.type === 'agent_settled') opts?.idle();
      if (e.type === 'message_end' && e.message.role === 'assistant') {
        const u = e.message.usage;
        if (u) {
          usage.inputTokens += u.input;
          usage.outputTokens += u.output;
          usage.cacheReadTokens += u.cacheRead;
          usage.costUsd += u.cost?.total || 0;
          opts?.onUsage({ ...usage });
        }
        if (e.message.stopReason === 'error') opts?.fail(e.message.errorMessage || 'PI model failed');
      }
    }
  });
  try {
    const state = await rpc('get_state');
    if (opts) signal.removeEventListener('abort', cancel);
    if (!opts) {
      const models: { id: string; provider: string; name: string; input: string[] }[] = (await rpc('get_available_models'))
        .models;
      const auth = new Map<string, string>();
      await Promise.all(
        [...new Set(models.map((m) => m.provider))].map(async (provider) => {
          try {
            const { stdout } = await run(path, ['auth', 'check', '--provider', provider, '--json'], {
              cwd,
              env: environment(path),
              timeout: 10000,
              signal: shutdown,
            });
            auth.set(provider, JSON.parse(stdout).authType);
          } catch {}
        }),
      );
      await stop();
      return models.map((m) => modelInfo('pi', m.provider, m.id, m.name, m.input.includes('image'), auth.get(m.provider)));
    }
    if (opts.model.billing === 'subscription') {
      const { stdout } = await run(path, ['auth', 'check', '--provider', opts.model.providerId, '--json'], {
        cwd,
        env: environment(path),
        timeout: 5000,
        signal: opts.signal,
      });
      if (
        modelInfo('pi', opts.model.providerId, opts.model.modelId, '', false, JSON.parse(stdout).authType).billing !==
        'subscription'
      )
        throw Error('PI authentication changed. Refresh models.');
    }
    if (state.model?.id !== opts.model.modelId || state.model.provider !== opts.model.providerId)
      throw Error('PI did not select requested model');
    return {
      prompt: async (text: string) => {
        void rpc('prompt', text).catch((e) => {
          if (!running.aborted) opts.fail(e.message);
        });
      },
      steer: async (text: string) => {
        await rpc('steer', text);
      },
      abort: async () => {
        await rpc('abort');
      },
      dispose: stop,
    } satisfies HarnessSession;
  } catch (e) {
    await stop();
    throw e;
  }
}

export function adapters(paths: Settings['harnessPaths'], shutdown?: AbortSignal): HarnessAdapter[] {
  return (['opencode', 'pi'] as const).map((id) => {
    const path = executable(paths[id] || id);
    const label = id === 'pi' ? 'PI' : 'OpenCode';
    const connect = id === 'pi' ? pi : openCode;
    return {
      id,
      async detect(): Promise<HarnessInfo> {
        const base = { id, label, path, version: null, models: [] };
        if (!path) return { ...base, status: 'not-found', detail: label + ' not found' };
        try {
          const { stdout } = await run(path, ['--version'], { env: environment(path), timeout: 5000, signal: shutdown });
          shutdown?.throwIfAborted();
          const models = await connect(path, undefined, shutdown);
          if (!Array.isArray(models)) throw Error('Model detection failed');
          return {
            ...base,
            version: stdout.trim(),
            models,
            status: models.length ? 'ready' : 'signed-out',
            detail: models.length ? 'Ready, ' + models.length + ' models' : 'Sign in to ' + label,
          };
        } catch (e) {
          return { ...base, status: 'error', detail: String(e) };
        }
      },
      async start(opts: Start) {
        opts.signal.throwIfAborted();
        const session = await connect(path!, opts);
        if (Array.isArray(session)) throw Error('Harness did not start');
        return session;
      },
    };
  });
}
