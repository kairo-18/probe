import { join, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { mkdirSync, statSync, realpathSync, createReadStream } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import {
  VIEWPORTS,
  TESTER_NAMES,
  type RpcMethod,
  type RpcResult,
  type RpcParams,
  type LaunchInput,
  type LaunchPlan,
  type Settings,
  type SessionSummary,
  type Project,
  type Finding,
  type ReplayAction,
  type ModelInfo,
  type ServerMessage,
} from '@probe/contract';
import { Store, emptyMap } from './store.ts';
import { Run } from './run.ts';
import { scope, Mask } from './safety.ts';
import { launchBrowser } from './browser.ts';
import { adapters, fixAgents, terminate, type HarnessAdapter } from './harness.ts';
import { verify, agentPrompt, exportFindings } from './findings.ts';
import { mcp } from './tools.ts';
import { review } from './review.ts';
import { writeHandoff } from './handoff.ts';

export const defaultDir = () => process.env.PROBE_DATA_DIR || join(homedir(), 'Library/Application Support/Probe');
const roles = {
  exploratory: 'First-time visitor',
  functional: 'Core journey',
  'edge-cases': 'Edge cases',
  responsive: 'Responsive',
};
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
const str = z.string().trim().min(1);
const url = str.url({ protocol: /^https?$/ }).refine((value) => {
  const u = new URL(value);
  return !u.username && !u.password && new Mask().text(value) === value;
}, 'Remove credentials from the URL');
const project = z.object({ name: str, path: str.nullable(), startCommand: z.string().nullable(), url });
const launchInput = z.object({
  target: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('url'), url }),
    z.object({ mode: z.literal('project'), projectId: str }),
    project.extend({ mode: z.literal('create'), path: z.string(), startCommand: z.string() }),
  ]),
  instructions: z.string(),
  strategies: z.array(z.enum(['exploratory', 'functional', 'edge-cases', 'responsive'])).min(1),
  viewports: z.array(z.enum(['desktop', 'tablet', 'phone'])).min(1),
  modelRef: str,
  testers: z.int().min(1).max(6),
  budgetUsd: z.number().min(1).max(25),
  maxTokens: z.int().min(100_000).max(100_000_000).nullable(),
  maxMinutes: z.number().min(5).max(60),
});
const harness = z.enum(['opencode', 'pi']);
const patch = z
  .strictObject({
    harness: harness.nullable(),
    modelRef: str.nullable(),
    fixAgent: z.enum(['claude-code', 'codex', 'opencode', 'pi']),
    testers: z.literal([1, 3, 5]),
    budgetUsd: z.literal([2, 5, 10]),
    verifyReplays: z.literal([1, 3, 5]),
    localOnly: z.boolean(),
    notifyCritical: z.boolean(),
    recordingsDir: str.refine(isAbsolute),
    keepRecordings: z.enum(['7 days', '30 days', 'Forever']),
    recordVideo: z.boolean(),
    saveBodies: z.boolean(),
    maskSecrets: z.boolean(),
    theme: z.enum(['light', 'dark']),
    harnessPaths: z.partialRecord(harness, z.string()),
  })
  .partial();
export function plan(input: LaunchInput, target: string, model?: ModelInfo): LaunchPlan {
  const { strategies, viewports, testers, instructions, modelRef, budgetUsd, maxTokens, maxMinutes } = input;
  const large = viewports.filter((v) => v !== 'phone');
  const responsive = viewports.filter((v) => v !== 'desktop').at(-1) || 'desktop';
  return {
    testers: Array.from({ length: testers }, (_, i) => {
      const strategy = strategies[i % strategies.length]!;
      const viewport =
        strategy === 'responsive' ? responsive : large[Math.floor(i / strategies.length) % large.length] || 'phone';
      return { name: TESTER_NAMES[i]!, role: roles[strategy], strategy, viewport, ...VIEWPORTS[viewport] };
    }),
    estimateUsd: model?.billing === 'api' ? Math.min(budgetUsd, Math.round(testers * maxMinutes * 11) / 100) : null,
    command: `probe run ${quote(target)} --instructions=${quote(instructions)} --model ${quote(modelRef)} --testers ${testers} --strategy ${strategies.join(',')} --viewport ${viewports.join(',')} --max-minutes ${maxMinutes} --budget ${budgetUsd} --max-tokens ${maxTokens ?? 'none'}`,
  };
}

export interface EngineOptions {
  dataDir: string;
  port?: number;
  token?: string;
  harnesses?: HarnessAdapter[];
  verifyReplays?: Settings['verifyReplays'];
}
export async function startEngine(options: EngineOptions) {
  const token = options.token || crypto.randomUUID();
  let address = '';
  const clients = new Map<WebSocket, Set<string>>();
  function push(msg: ServerMessage) {
    const json = JSON.stringify(msg);
    for (const ws of clients.keys()) if (ws.readyState === 1) ws.send(json);
  }
  function frame(id: string, jpeg: Buffer) {
    for (const [ws, ids] of clients)
      if (ids.has(id) && ws.readyState === 1 && ws.bufferedAmount < 1e6) ws.send(Buffer.concat([Buffer.from(id), jpeg]));
  }
  const db = new Store(options.dataDir, push);
  const running = new Map<string, Run[]>();
  const stopping = new AbortController();
  let browser: ReturnType<typeof launchBrowser> | undefined;
  function getBrowser() {
    return (browser ??= launchBrowser().catch((e) => {
      browser = undefined;
      throw e;
    }));
  }
  let drivers = options.harnesses ?? adapters(db.settings.harnessPaths, stopping.signal);
  let cache: Promise<RpcResult<'harness.list'>> | undefined;
  function detect(refresh = false) {
    if (refresh) {
      drivers = options.harnesses ?? adapters(db.settings.harnessPaths, stopping.signal);
      cache = undefined;
    }
    return (cache ??= Promise.all(drivers.map((d) => d.detect())).then((harnesses) => ({
      harnesses,
      fixAgents: fixAgents(db.settings.harnessPaths),
    })));
  }
  const projects = () => db.all('projects').reverse();
  function saveProject(p: Project) {
    db.put('projects', p.id, p);
    push({ type: 'projects', projects: projects() });
    return p;
  }
  function finding(f: Finding) {
    db.put('findings', f.id, f, f.sessionId);
    push({ type: 'finding', sessionId: f.sessionId, finding: f, isNew: false });
    return f;
  }
  const pending = new Map<Promise<Finding>, string>();
  const queue: (() => void)[] = [];
  let active = 0;
  function recheck(f: Finding, actions: ReplayAction[], override?: string) {
    const s = db.get('sessions', f.sessionId);
    const job = (async () => {
      if (active >= 2) await new Promise<void>((resolve) => queue.push(resolve));
      active++;
      try {
        stopping.signal.throwIfAborted();
        if (!override && !running.has(s.id)) {
          const project = projects().find((p) => p.id === s.projectId);
          if (project?.url === s.targetUrl && project.startCommand) {
            await scope(s.targetUrl, db.settings.localOnly);
            await ready(project);
          }
        }
        const update = () => {
          if (override) return;
          const { triage, sentHistory } = db.get('findings', f.id);
          finding(Object.assign(f, { triage, sentHistory }));
        };
        return await verify(
          await getBrowser(),
          f,
          override || s.targetUrl,
          db.settings.localOnly,
          s.instructions,
          actions,
          update,
          stopping.signal,
        );
      } catch (e) {
        if (!override) {
          f.verification = 'Not verified';
          f.verificationNote = String(e);
          finding(f);
        }
        throw e;
      } finally {
        active--;
        queue.shift()?.();
      }
    })();
    pending.set(job, s.projectId);
    const finish = () => {
      pending.delete(job);
      release(s.projectId);
    };
    void job.then(finish, finish);
    return job;
  }
  const cleanup = new Set<Promise<void>>();
  function release(projectId: string) {
    const child = services.get(projectId);
    if (
      !child ||
      [...pending.values()].includes(projectId) ||
      [...running.values()].some((rs) => rs[0]?.o.s.projectId === projectId)
    )
      return;
    services.delete(projectId);
    const task = terminate(child);
    cleanup.add(task);
    void task.finally(() => cleanup.delete(task));
  }
  const services = new Map<string, ReturnType<typeof spawn>>();
  async function ready(p: Project, runs?: Run[]) {
    if (!p.startCommand || !p.path) return;
    const until = Date.now() + 60000;
    while (Date.now() < until && !stopping.signal.aborted && !runs?.every((r) => r.stopped)) {
      try {
        const r = await fetch(p.url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(1000) });
        if (r.status) return;
      } catch {}
      if (stopping.signal.aborted || runs?.every((r) => r.stopped)) return;
      if (!services.has(p.id)) {
        const child = spawn('/bin/sh', ['-c', p.startCommand], { cwd: p.path, detached: true, stdio: 'ignore' });
        services.set(p.id, child);
        await new Promise<void>((resolve, reject) => {
          child.once('spawn', resolve);
          child.once('error', reject);
        });
      } else if (services.get(p.id)!.exitCode !== null) throw Error('Start command exited before the app was ready');
      await sleep(300);
    }
    throw Error('Project did not respond in 60 seconds');
  }
  const starts = new Set<Promise<void>>();
  const started = new Set<Run>();
  const waiting: Run[] = [];
  function pump() {
    while (!stopping.signal.aborted && started.size < 6 && waiting.length) {
      const r = waiting.shift()!;
      if (r.stopped) continue;
      started.add(r);
      const start = r.start().catch((e) => r.fail(String(e)));
      starts.add(start);
      void start.finally(() => starts.delete(start));
    }
  }
  async function launch(raw: LaunchInput, preview: boolean) {
    const input = launchInput.parse(raw);
    const { target, modelRef, budgetUsd, maxTokens, maxMinutes, strategies, viewports } = input;
    const existing = target.mode === 'project' ? db.get('projects', target.projectId) : undefined;
    const targetUrl = target.mode === 'project' ? existing!.url : target.url;
    const settings = db.settings;
    settings.verifyReplays = options.verifyReplays ?? settings.verifyReplays;
    const model = (await detect()).harnesses.flatMap((h) => h.models).find((m) => m.ref === modelRef);
    const previewPlan = plan(input, targetUrl, model);
    if (preview) return previewPlan;
    if (!model || model.policy === 'blocked') throw Error(model?.policyNote || 'Select an available model');
    const dest = await scope(targetUrl, settings.localOnly);
    stopping.signal.throwIfAborted();
    const p =
      existing ??
      (target.mode === 'url'
        ? projects().find((p) => p.kind === 'url' && new URL(p.url).origin === dest.origin)
        : undefined) ??
      saveProject({
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        url: targetUrl,
        ...(target.mode === 'create'
          ? { name: target.name, path: target.path || null, startCommand: target.startCommand || null, kind: 'project' }
          : { kind: 'url', name: dest.host, path: null, startCommand: null }),
      });
    const id = crypto.randomUUID(),
      createdAt = Date.now();
    const instructions = new Mask().text(input.instructions);
    const s: SessionSummary = {
      id,
      projectId: p.id,
      projectName: p.name,
      name: instructions.split('\n')[0]?.slice(0, 80) || p.name,
      targetUrl,
      instructions,
      createdAt,
      endedAt: null,
      endReason: null,
      modelRef,
      modelLabel: model.label,
      billing: model.billing,
      budgetUsd,
      maxTokens,
      maxMinutes,
      strategies,
      viewports,
      bugCount: 0,
      testers: previewPlan.testers.map((tester, index) => ({
        ...tester,
        id: crypto.randomUUID(),
        index,
        modelLabel: model.label,
        status: 'queued',
        statusReason: null,
        clockMs: 0,
        clockAt: createdAt,
        now: 'Queued',
        hasFrames: false,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
      })),
    };
    const map = emptyMap();
    mkdirSync(join(settings.recordingsDir, id), { recursive: true, mode: 0o700 });
    db.put('folders', id, settings.recordingsDir, id);
    db.put('map', id, map, id);
    let reason: SessionSummary['endReason'] = 'completed';
    let finished = 0;
    const runs: Run[] = [];
    const timer = setInterval(() => limits(), 250);
    function limits() {
      const cost = s.testers.reduce((sum, t) => sum + t.usage.costUsd, 0);
      const tokens = s.testers.reduce((sum, { usage: u }) => sum + u.inputTokens + u.outputTokens + u.cacheReadTokens, 0);
      const limit =
        ['api', 'unknown'].includes(s.billing) && cost >= budgetUsd
          ? 'budget'
          : maxTokens !== null && tokens >= maxTokens
            ? 'token-limit'
          : runs.some((r) => r.time() >= maxMinutes * 60000)
            ? 'time-limit'
            : null;
      if (limit) for (const r of runs) void r.stop(limit);
    }
    function changed(r: Run, end?: SessionSummary['endReason']) {
      if (end) {
        if (end !== 'completed') reason = end;
        started.delete(r);
        if (++finished === runs.length) {
          clearInterval(timer);
          s.endedAt = Date.now();
          s.endReason = reason;
          s.review = review(s, db.all('events', id), map);
          running.delete(id);
          release(p.id);
        }
        pump();
      }
      db.save(s);
      if (!end) limits();
    }
    for (const t of s.testers) {
      const r: Run = new Run({
        s,
        t,
        settings,
        brief: input.instructions,
        model,
        db,
        map,
        url: address,
        adapter: drivers.find((a) => a.id === model.harness)!,
        browser: getBrowser,
        frame,
        changed: (end) => changed(r, end),
        peers: () => runs,
        verify: recheck,
      });
      runs.push(r);
    }
    running.set(id, runs);
    db.save(s);
    void ready(p, runs).then(
      () => {
        waiting.push(...runs);
        pump();
      },
      (e) => runs.forEach((r) => void r.fail(String(e))),
    );
    return db.summary(s);
  }
  type Handlers = { [K in RpcMethod]: (p: RpcParams<K>) => RpcResult<K> | Promise<RpcResult<K>> };
  function select(id: string, testerId?: string) {
    const runs = running.get(id)?.filter((r) => !testerId || r.t.id === testerId);
    if (!runs?.length) throw Error('Tester not active in this engine');
    return runs;
  }
  const handlers: Handlers = {
    'app.bootstrap': () => ({
      version: '0.1.0',
      projects: projects(),
      sessions: db
        .all('sessions')
        .reverse()
        .map((s) => db.summary(s)),
      settings: db.settings,
      storageBytes: db.bytes(),
    }),
    'harness.list': (p) => detect(p.refresh),
    'project.create': (p) =>
      saveProject({ ...project.parse(p), kind: 'project', id: crypto.randomUUID(), createdAt: Date.now() }),
    'project.update': (p) => saveProject({ ...db.get('projects', p.id), ...project.partial().parse(p.patch) }),
    'project.remove': (p) => {
      db.db.prepare('DELETE FROM projects WHERE id=?').run(p.id);
      push({ type: 'projects', projects: projects() });
      return null;
    },
    'session.plan': (p) => launch(p, true) as Promise<LaunchPlan>,
    'session.launch': (p) => launch(p, false) as Promise<SessionSummary>,
    'session.get': (p) => db.detail(p.id),
    'session.frames': (p) => {
      const frames = db
        .all('frames', p.id)
        .filter((f) => f.testerId === p.testerId)
        .map(({ t, offset, length }) => ({ t, offset, length }));
      return { file: frames.length ? p.testerId + '.mjpeg' : null, frames };
    },
    'session.remove': (p) => {
      db.remove(p.id);
      return null;
    },
    'session.pause': async (p) => {
      await Promise.all(select(p.id, p.testerId).map((r) => r.pause()));
      return null;
    },
    'session.resume': async (p) => {
      await Promise.all(select(p.id, p.testerId).map((r) => r.resume()));
      return null;
    },
    'session.stop': async (p) => {
      await Promise.all(select(p.id, p.testerId).map((r) => r.stop('user-stopped')));
      return null;
    },
    'session.steer': (p) => select(p.id, str.parse(p.testerId))[0]!.steer(str.parse(p.text)),
    'finding.triage': (p) => {
      const f = finding({ ...db.get('findings', p.id), triage: z.enum(['accepted', 'open', 'dismissed']).parse(p.triage) });
      const s = running.get(f.sessionId)?.[0]!.o.s ?? db.get('sessions', f.sessionId);
      s.bugCount = db.all('findings', s.id).filter((f) => f.triage !== 'dismissed').length;
      if (s.endedAt || running.has(s.id)) db.save(s);
      return f;
    },
    'finding.verify': async (p) => {
      const f = db.get('findings', p.id);
      if (f.verification === 'Verifying') throw Error('This finding is already being verified');
      if (p.url !== undefined) await scope(url.parse(p.url), db.settings.localOnly);
      const values = z.array(z.string()).parse(p.values ?? []);
      for (const a of f.repro.actions)
        if (a.do === 'fill' && a.value === '[masked]') {
          if (!values.length) throw Error('Supply masked inputs with --value');
          a.value = values.shift()!;
        }
      const actions = f.repro.actions;
      f.repro = db.get('findings', p.id).repro;
      f.replays.planned = db.settings.verifyReplays;
      return recheck(f, actions, p.url);
    },
    'finding.export': (p) => ({
      text: exportFindings(
        p.ids.map((id) => db.get('findings', id)),
        p.format,
        (id) => db.get('sessions', id),
      ),
    }),
    'finding.agentPrompt': (p) => {
      const f = db.get('findings', p.id);
      return { text: agentPrompt(f, db.get('sessions', f.sessionId)) };
    },
    'finding.send': async (p) => {
      const f = db.get('findings', p.id);
      const path = db.get('projects', db.get('sessions', f.sessionId).projectId).path;
      const agent = fixAgents(db.settings.harnessPaths).find((a) => a.id === p.agent);
      if (!path) throw Error('This project has no folder. Edit the project to add one, then send the bug again.');
      if (!agent?.path) throw Error('That coding agent was not found on this computer.');
      const script = writeHandoff(options.dataDir, path, { id: agent.id, path: agent.path }, str.parse(p.prompt));
      await promisify(execFile)(process.platform === 'darwin' ? 'open' : 'xdg-open', [script]);
      f.sentHistory.push({ agent: agent.label, at: Date.now() });
      return finding(f);
    },
    'storage.stats': () => ({ recordingsDir: db.settings.recordingsDir, bytes: db.bytes() }),
    'settings.update': (p) => {
      const settings: Settings = { ...db.settings, ...patch.parse(p.patch) };
      if (p.patch.harnessPaths) {
        cache = undefined;
        drivers = options.harnesses ?? adapters(settings.harnessPaths, stopping.signal);
      }
      mkdirSync(settings.recordingsDir, { recursive: true });
      db.put('settings', 'settings', settings);
      push({ type: 'settings', settings });
      return settings;
    },
  };
  async function rpc<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>> {
    if (!Object.hasOwn(handlers, method)) throw Error('Unknown method');
    return handlers[method](params);
  }
  function allowed(req: IncomingMessage) {
    const origin = req.headers.origin;
    return !origin || origin === 'probe-app://app' || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
  }
  function auth(req: IncomingMessage, u: URL) {
    return (
      req.headers.authorization === 'Bearer ' + token || (u.pathname !== '/rpc' && u.searchParams.get('token') === token)
    );
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (!allowed(req)) return res.writeHead(403).end();
    if (req.headers.origin) res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const u = new URL(req.url!, address);
    if (u.pathname.startsWith('/mcp/')) {
      const r = [...running.values()].flat().find((r) => u.pathname === '/mcp/' + r.token);
      if (!r || req.headers.authorization !== 'Bearer ' + r.token || req.headers.origin) return res.writeHead(403).end();
      return mcp(req, res, r.call.bind(r));
    }
    if (!auth(req, u)) return res.writeHead(401).end();
    res.setHeader('Cache-Control', 'no-store');
    if (u.pathname === '/rpc' && req.method === 'POST') {
      res.setHeader('Content-Type', 'application/json');
      let data = '';
      for await (const chunk of req.setEncoding('utf8')) {
        data += chunk;
        if (data.length > 1e6) throw Error('Request too large');
      }
      const { method, params } = JSON.parse(data);
      return res.end(JSON.stringify({ ok: true, result: await rpc(method, params ?? {}) }));
    }
    const match = u.pathname.match(/^\/artifacts\/([a-f0-9-]{36})\/([a-f0-9-]+\.(jpg|mjpeg))$/);
    if (match && req.method === 'GET') {
      const folder = db.folder(match[1]!);
      const dir = realpathSync(folder);
      if (dir !== join(realpathSync(db.get('folders', match[1]!)), match[1]!)) throw Error('Invalid folder');
      const file = join(dir, match[2]!);
      if (realpathSync(file) !== file) throw Error('Invalid path');
      const size = statSync(file).size;
      const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
      const suffix = range && !range[1];
      const start = suffix ? Math.max(0, size - Number(range[2])) : Number(range?.[1] || 0);
      const end = suffix ? size - 1 : Math.min(Number(range?.[2] || size - 1), size - 1);
      if (start > end || (req.headers.range && !range))
        return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
      if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.writeHead(range ? 206 : 200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': 'image/jpeg',
      });
      return createReadStream(file, { start, end })
        .on('error', () => res.destroy())
        .pipe(res);
    }
    res.writeHead(404).end();
  }
  const server = createServer((req, res) => {
    void handle(req, res).catch((e) => {
      if (!res.headersSent && req.url !== '/rpc') res.writeHead(404);
      res.end(JSON.stringify({ ok: false, error: { code: 'ENGINE', message: e.message } }));
    });
  });
  const ws = new WebSocketServer({ noServer: true, maxPayload: 65536 });
  server.on('upgrade', (req, socket, head) => {
    if (!URL.canParse(req.url!, address)) return socket.destroy();
    const u = new URL(req.url!, address);
    if (!allowed(req) || !auth(req, u) || u.pathname !== '/ws') return socket.destroy();
    ws.handleUpgrade(req, socket, head, (client) => {
      clients.set(client, new Set());
      client.on('close', () => clients.delete(client));
      client.on('error', () => client.terminate());
      client.on('message', (data) => {
        try {
          const m = JSON.parse((data as Buffer).toString());
          if (m.type === 'preview') clients.set(client, new Set(m.testerIds));
        } catch {
          client.terminate();
        }
      });
    });
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(options.port || 0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('Failed to bind');
  address = 'http://127.0.0.1:' + addr.port;
  async function close() {
    if (stopping.signal.aborted) return;
    stopping.abort();
    for (const client of clients.keys()) client.terminate();
    ws.close();
    server.close();
    server.closeAllConnections();
    await Promise.allSettled([...running.values()].flat().map((r) => r.stop('user-stopped')));
    await (await browser?.catch(() => null))?.close();
    await Promise.allSettled([...pending.keys(), ...starts, cache]);
    for (const id of services.keys()) release(id);
    await Promise.allSettled(cleanup);
    db.db.close();
  }
  return { url: address, token, rpc, close };
}
