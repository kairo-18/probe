import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Finding, SessionSummary } from '@probe/contract';
import { listProjectBugs } from '../src/findings/project-bugs.ts';
import { sourceLink } from '../src/findings/source-editor.ts';
import { ProjectServers } from '../src/projects/project-servers.ts';
import { numberIfUsed } from '../src/sessions/new-session.ts';
import { setup } from './helpers.ts';

const run = (createdAt: number, endedAt: number | null = createdAt + 1) =>
  ({ id: 'run' + createdAt, name: 'Run ' + createdAt, createdAt, endedAt }) as SessionSummary;
const bug = (title: string, createdAt: number, values: Partial<Finding> = {}) =>
  ({
    id: title + createdAt,
    title,
    createdAt,
    path: '/cart',
    severity: 'High',
    verification: 'Verified',
    repro: { actions: [], checks: [{ type: 'textVisible', text: title }] },
    ...values,
  }) as Finding;
const standings = (runs: SessionSummary[], findings: Record<string, Finding[]>) =>
  listProjectBugs(runs, (id) => findings[id] ?? []).map(({ finding, standing, sightings }) => [
    finding.title,
    standing,
    sightings.length,
  ]);

test('a defect is listed once per project, with its standing after the last finished run', () => {
  const findings = {
    run1: [bug('Total ignores discount', 1), bug('Menu overlaps logo', 1)],
    run2: [bug('Total ignores discount', 2), bug('Checkout button does nothing', 2, { severity: 'Critical' })],
  };
  assert.deepEqual(standings([run(2), run(1)], findings), [
    ['Checkout button does nothing', 'New', 1],
    ['Total ignores discount', 'Still there', 2],
    ['Menu overlaps logo', 'Not in last run', 1],
  ]);
  assert.deepEqual(
    standings([run(3, null), run(2), run(1)], findings).map(([, standing]) => standing),
    ['New', 'Still there', 'Not in last run'],
    'a run that has not finished proves nothing yet',
  );
});

test('the same words for two users stay two bugs, also across runs', () => {
  const seenAs = (signInAs: string, createdAt: number) => bug('Customers are listed', createdAt, { signInAs });
  const bugs = listProjectBugs([run(2), run(1)], (id) =>
    id === 'run2' ? [seenAs('Admin', 2), seenAs('Member', 2)] : [seenAs('Member', 1), seenAs('Admin', 1)],
  );
  assert.deepEqual(
    bugs.map(({ finding, sightings }) => [finding.signInAs, sightings.length]),
    [
      ['Admin', 2],
      ['Member', 2],
    ],
  );
});

test('gone and returned follow the latest replay, not the oldest', () => {
  const gone = bug('Total ignores discount', 1, { verification: 'No longer reproduces', checkedAt: 10 });
  assert.deepEqual(standings([run(1)], { run1: [gone] })[0]?.[1], 'Gone');
  const seenAgain = { run1: [gone], run2: [bug('Total ignores discount', 2)] };
  assert.deepEqual(standings([run(2), run(1)], seenAgain)[0]?.[1], 'Returned');
  const checked = (status: 'Passed' | 'Returned' | 'Needs review', at: number) => ({
    ...gone,
    regression: { expectedText: '$60', lastRun: { status, at, note: '' } },
  });
  assert.deepEqual(standings([run(1)], { run1: [checked('Returned', 20)] })[0]?.[1], 'Returned');
  assert.deepEqual(standings([run(1)], { run1: [checked('Returned', 5)] })[0]?.[1], 'Gone');
  assert.deepEqual(standings([run(1)], { run1: [checked('Needs review', 20)] })[0]?.[1], 'Gone');
});

test('the same general check on two pages, or twice in one run, stays two bugs', () => {
  const blank = (createdAt: number, path: string, title: string) =>
    bug(title, createdAt, { path, repro: { actions: [], checks: [{ type: 'blankPage' }] } });
  const pages = { run1: [blank(1, '/orders', 'Orders is empty')], run2: [blank(2, '/help', 'Help is blank')] };
  assert.equal(standings([run(2), run(1)], pages).length, 2);
  assert.equal(standings([run(1)], { run1: [bug('Same words', 1), bug('Same words', 1)] }).length, 2);
});

test('a source link stays inside the project folder', (context) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'probe-source-')));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'app');
  mkdirSync(join(project, 'src'), { recursive: true });
  writeFileSync(join(project, 'src', 'Pay Form.tsx'), '');
  writeFileSync(join(root, 'secret.ts'), '');
  symlinkSync(join(root, 'secret.ts'), join(project, 'src', 'link.ts'));
  assert.equal(sourceLink(project, 'src/Pay Form.tsx:61', 'zed'), `zed://file${project}/src/Pay%20Form.tsx:61`);
  for (const position of ['../secret.ts:1', 'src/link.ts:1', 'src/missing.ts:1', 'src:1', ''])
    assert.throws(() => sourceLink(project, position), /not found in the project folder/, position);
});

test('a start command that fails is explained with its last output', async (context) => {
  const shutdown = new AbortController();
  const servers = new ProjectServers(shutdown.signal, () => false);
  context.after(() => servers.stopAll());
  const startCommand =
    'echo "\u001b[31mError: Cannot find module vite\u001b[0m" >&2; echo password=hunter2secret; exit 1';
  const project = { id: 'p', url: 'http://127.0.0.1:9', path: tmpdir(), startCommand } as never;
  await assert.rejects(servers.ensureReady(project), (error: Error) => {
    assert.match(error.message, /^Start command exited.*\nLast output:\nError: Cannot find module vite/s);
    assert.doesNotMatch(error.message, /hunter2secret/);
    assert.ok(!error.message.includes('\u001b'));
    return true;
  });
});

test('runs with the same instructions get a number, and can be renamed', async (context) => {
  assert.equal(numberIfUsed('Checkout', []), 'Checkout');
  assert.equal(numberIfUsed('Checkout', ['Checkout', 'Checkout (2)']), 'Checkout (3)');
  assert.equal(numberIfUsed('x'.repeat(80), ['x'.repeat(80)]).length, 80);

  const { rpc, input, done } = await setup(context, async (call) => {
    await call('open', { url: '/' });
    await call('finish', { journeys: [] });
  });
  const first = await rpc('session.launch', input);
  await done(first.id);
  const second = await rpc('session.launch', input);
  assert.equal(second.name, first.name + ' (2)');
  await done(second.id);
  assert.equal((await rpc('session.rename', { id: first.id, name: '  Smoke run ' })).name, 'Smoke run');
  assert.equal((await rpc('session.get', { id: first.id })).name, 'Smoke run');
  await assert.rejects(rpc('session.rename', { id: first.id, name: ' ' }));
  assert.deepEqual(await rpc('project.bugs', { projectId: first.projectId }), []);
});
