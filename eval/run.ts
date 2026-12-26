// Reproducible evaluation on the seeded Skerry app.
//   pnpm eval --model pi:openai-codex/gpt-6-luna [--runs 1] [--minutes 5] [--testers 3] [--tokens n] [--clean] [--strategy a,b] [--out file]
// Scoring needs no judge: every verified finding is replayed against variants with exactly one bug fixed.
// If it stops reproducing when F3 is fixed, it is F3. If it still reproduces with everything fixed, it is not a seeded bug.
// --clean runs the testers on the fully fixed app instead: every verified finding there is a false alarm or a real unseeded issue.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { Finding, RpcMethod, RpcParams, RpcResponse, RpcResult, SessionDetail, Strategy } from '../packages/contract/src/index.ts';
// @ts-expect-error plain JavaScript fixture
import { startSkerry } from '../fixtures/skerry/server.mjs';

const { values: a } = parseArgs({ options: {
  model: { type: 'string' }, runs: { type: 'string', default: '1' }, minutes: { type: 'string', default: '5' }, testers: { type: 'string', default: '3' }, tokens: { type: 'string', default: 'none' },
  strategy: { type: 'string', default: 'exploratory,edge-cases,responsive' }, clean: { type: 'boolean', default: false }, out: { type: 'string' },
} });
if (!a.model) { console.error('Pass --model <harness:provider/model>. List them with: pnpm probe models'); process.exit(2); }

const root = path.join(import.meta.dirname, '..');
const truth = JSON.parse(await readFile(path.join(root, 'fixtures/skerry/bugs.json'), 'utf8')).bugs as Array<{ id: string; title: string; severity: string; keywords: string[] }>;
const INSTRUCTIONS = 'Book a ferry crossing the way a first-time visitor would, from search to confirmation. Then try to break the passenger, date and vehicle limits, look up a booking, and check the whole flow on a phone.';
const PAGES = ['/', '/sailings', '/book/passengers', '/book/vehicle', '/book/payment', '/book/confirmed', '/manage', '/timetable', '/fares', '/help'];

const dataDir = await mkdtemp(path.join(tmpdir(), 'probe-eval-'));
const engine = spawn(process.execPath, [path.join(root, 'packages/engine/src/main.ts')], { env: { ...process.env, PROBE_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'inherit'] });
const { url, token } = await new Promise<{ url: string; token: string }>((resolve, reject) => {
  let buf = '';
  engine.stdout.on('data', (d) => { buf += d; for (const line of buf.split('\n')) { try { const m = JSON.parse(line); if (m.type === 'ready') resolve(m); } catch { /* partial or log line */ } } });
  engine.on('exit', (c) => reject(new Error('engine exited ' + c)));
});
async function rpc<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>> {
  const r = await fetch(url + '/rpc', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) });
  const j = await r.json() as RpcResponse<M>;
  if (!j.ok) throw new Error(method + ': ' + j.error.message);
  return j.result;
}
const variants: Record<string, { url: string; close(): Promise<void> }> = { all: await startSkerry({ port: 0, fixed: 'all' }) };
for (const b of truth) variants[b.id] = await startSkerry({ port: 0, fixed: [b.id] });

/** Seeded bug ID, or null when the behaviour is not one of the seeded bugs. */
async function attribute(f: Finding): Promise<string | null> {
  const still = async (v: string) => (await rpc('finding.verify', { id: f.id, url: variants[v].url })).replays.reproduced > 0;
  if (await still('all')) return null;
  const left = await Promise.all(truth.map((b) => still(b.id)));
  // A reproduction can pass through two bugs, and fixing either one stops it: then the title decides.
  const gone = truth.filter((_, i) => !left[i]);
  return (gone.find((b) => b.keywords.some((k) => f.title.toLowerCase().includes(k))) ?? gone[0])?.id ?? null;
}

const rows = [];
try {
  for (let run = 1; run <= Number(a.runs); run++) {
    const app = await startSkerry({ port: 0, fixed: a.clean ? 'all' : [] });
    const started = Date.now();
    const s = await rpc('session.launch', { target: { mode: 'url', url: app.url }, instructions: INSTRUCTIONS, strategies: a.strategy.split(',') as Strategy[], viewports: ['desktop', 'phone'], modelRef: a.model, testers: Number(a.testers), budgetUsd: 1, maxTokens: a.tokens === 'none' ? null : Number(a.tokens), maxMinutes: Number(a.minutes) });
    let d: SessionDetail;
    do { await new Promise((r) => setTimeout(r, 2000)); d = await rpc('session.get', { id: s.id }); }
    while (d.testers.some((t) => ['queued', 'running', 'paused'].includes(t.status)) || d.findings.some((f) => f.verification === 'Verifying'));
    const findings = await Promise.all(d.findings.map(async (f) => {
      const bug = f.verification !== 'Verified' ? undefined : a.clean ? null : await attribute(f);
      return { label: f.label, title: f.title, severity: f.severity, verification: f.verification, runs: f.runsText, note: f.verificationNote, bug, checks: f.repro.checks, actions: f.repro.actions };
    }));
    const verified = findings.filter((f) => f.bug !== undefined), hits = new Set(verified.map((f) => f.bug).filter((b) => typeof b === 'string'));
    const seen = new Set(d.events.map((e) => e.path.split('?')[0].replace(/^\/manage\/.+/, '/manage')));
    const u = d.testers.reduce((x, t) => ({ input: x.input + t.usage.inputTokens + t.usage.cacheReadTokens, output: x.output + t.usage.outputTokens }), { input: 0, output: 0 });
    if (process.env.PROBE_EVAL_EVENTS) await writeFile(process.env.PROBE_EVAL_EVENTS, d.events.map((e) => `${d.testers.find((t) => t.id === e.testerId)!.name} ${e.k} ${(e.t / 1000).toFixed(0)}s ${e.ok ? '' : 'FAIL '}${e.verb} | ${e.target} | ${e.detail}`).join('\n'));
    rows.push({
      run, model: a.model, clean: a.clean, endReason: d.endReason, review: d.review?.map((n) => n.text), testers: d.testers.map((t) => ({ name: t.name, strategy: t.strategy, status: t.status, reason: t.statusReason, steps: d.events.filter((e) => e.testerId === t.id).length })),
      seconds: Math.round((Date.now() - started) / 1000), steps: d.events.length, toolErrorRate: +(d.events.filter((e) => !e.ok).length / Math.max(1, d.events.length)).toFixed(3),
      tokens: u, coverage: +(PAGES.filter((p) => seen.has(p)).length / PAGES.length).toFixed(2),
      recall: a.clean ? null : +(hits.size / truth.length).toFixed(2), found: [...hits].sort(),
      precision: verified.length ? +(verified.filter((f) => f.bug).length / verified.length).toFixed(2) : null, findings,
    });
    console.log(JSON.stringify(rows.at(-1), null, 2));
    await app.close();
  }
} finally {
  await Promise.all(Object.values(variants).map((v) => v.close()));
  await new Promise<void>((r) => { engine.removeAllListeners('exit'); engine.on('exit', () => r()); engine.kill('SIGTERM'); setTimeout(() => { engine.kill('SIGKILL'); r(); }, 8000).unref(); });
  await rm(dataDir, { recursive: true, force: true });
}
const out = a.out ?? path.join(root, 'eval/results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(rows, null, 2) + '\n');
console.log('Saved ' + out);
