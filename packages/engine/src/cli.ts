#!/usr/bin/env node
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LaunchInput, Strategy, ViewportName } from '@probe/contract';
import { startEngine, defaultDir } from './engine.ts';

const string = { type: 'string' } as const;
const usage =
  'probe run <url> [--instructions text] [--model harness:provider/model] [--testers n] [--strategy a,b] [--viewport a,b] [--max-minutes n] [--budget n] [--max-tokens n|none] [--verify 1|3|5] [--json]\nprobe verify <id or label> [--session id] [--url url] [--value text]\nprobe models | sessions | findings [--session id] [--json]';
async function main() {
  const {
    values: a,
    positionals: [command, arg],
  } = parseArgs({
    allowPositionals: true,
    options: {
      instructions: string,
      model: string,
      testers: string,
      strategy: string,
      viewport: string,
      'max-minutes': string,
      budget: string,
      'max-tokens': string,
      verify: string,
      json: { type: 'boolean' },
      url: string,
      session: string,
      value: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (a.help) return console.log(usage);
  if (a.verify && !['1', '3', '5'].includes(a.verify)) throw Error('Use --verify 1, 3 or 5');
  const { rpc, close } = await startEngine({
    dataDir: defaultDir(),
    verifyReplays: a.verify ? (Number(a.verify) as 1 | 3 | 5) : undefined,
  });
  async function stop() {
    await close();
    process.exit(130);
  }
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) void stop();
  }, 500).unref();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.once('SIGHUP', stop);
  function output(data: unknown, lines: string[]) {
    console.log(a.json ? JSON.stringify(data) : stripVTControlCharacters(lines.join('\n')));
  }
  try {
    if (command === 'models') {
      const { harnesses } = await rpc('harness.list', {});
      return output(
        harnesses,
        harnesses.flatMap((h) => [
          h.label + ' ' + h.detail,
          ...h.models.map((m) => [m.ref, m.billingLabel, m.policyNote].join('\t')),
        ]),
      );
    }
    const { sessions, settings } = await rpc('app.bootstrap', {});
    if (command === 'sessions')
      return output(
        sessions,
        sessions.map((s) => [s.id, s.name, s.endReason || 'active', s.bugCount].join('\t')),
      );
    if (command === 'findings' || (command === 'verify' && arg)) {
      const selected = a.session ? sessions.filter((s) => s.id === a.session) : sessions;
      if (a.session && !selected.length) throw Error('Unknown session');
      const findings = (await Promise.all(selected.map((s) => rpc('session.get', { id: s.id })))).flatMap((d) => d.findings);
      if (command === 'findings')
        return output(
          findings,
          findings.map((f) => [f.sessionId, f.label, f.id, f.verification, f.title].join('\t')),
        );
      const f = findings.find((f) => f.id === arg || f.label === arg);
      if (!f) throw Error('Finding not found');
      const result = await rpc('finding.verify', { id: f.id, url: a.url, values: a.value });
      output(result, [
        result.label + ' ' + result.title,
        result.verification + ' ' + result.runsText,
        result.verificationNote || '',
      ]);
      if (result.replays.reproduced) process.exitCode = 1;
      return;
    }
    if (command !== 'run' || !arg) throw Error(usage);
    const models = (await rpc('harness.list', {})).harnesses.flatMap((h) => h.models);
    const safe = models.filter((m) => m.policy !== 'blocked' && ['subscription', 'free', 'local'].includes(m.billing));
    const modelRef =
      a.model ??
      (safe.find((m) => m.ref === settings.modelRef) ?? safe.find((m) => m.harness === settings.harness) ?? safe[0])?.ref;
    if (!modelRef) throw Error('Select a model explicitly with --model. See probe models.');
    const input: LaunchInput = {
      modelRef,
      target: { mode: 'url', url: arg },
      instructions: a.instructions ?? '',
      testers: Number(a.testers ?? settings.testers),
      strategies: (a.strategy || 'exploratory,functional,responsive').split(',') as Strategy[],
      viewports: (a.viewport || 'desktop,phone').split(',') as ViewportName[],
      maxMinutes: Number(a['max-minutes'] ?? 15),
      budgetUsd: Number(a.budget ?? settings.budgetUsd),
      maxTokens: a['max-tokens'] === 'none' ? null : Number(a['max-tokens'] ?? 10_000_000),
    };
    const { id } = await rpc('session.launch', input);
    if (!a.json) console.error('Session ' + id);
    for (;;) {
      await sleep(500);
      const d = await rpc('session.get', { id });
      if (!d.endedAt || d.findings.some((f) => f.verification === 'Verifying')) continue;
      output(d, [
        id + ' ' + d.endReason + ' ' + d.events.length + ' steps',
        ...d.testers.map((t) => t.name + ' ' + t.status + ' ' + (t.statusReason || '')),
        ...d.findings.map((f) => [f.label, f.verification, f.title].join('\t')),
        ...(d.review?.length ? ['What limited this run:', ...d.review.map((n) => '- ' + n.text)] : []),
      ]);
      if (['error', 'usage-limit'].includes(d.endReason ?? '') || d.testers.some((t) => t.status === 'failed'))
        process.exitCode = 1;
      return;
    }
  } finally {
    await close();
  }
}
main().catch((e) => {
  console.error(stripVTControlCharacters(e.message));
  process.exitCode = 1;
});
