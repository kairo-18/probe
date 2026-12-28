import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { MAX_TESTERS, type LaunchInput, type SessionSummary, type Tester } from '@probe/contract';
import { parseTesterSpec } from '../src/cli/run-session.ts';
import { launchInputSchema } from '../src/engine/input-schemas.ts';
import { assertTargetUsable } from '../src/projects/target-project.ts';
import { createLaunchPlan } from '../src/sessions/launch-plan.ts';
import { firstPrompt } from '../src/tester/prompts.ts';
import { setup } from './helpers.ts';

test('launch plan and schema support custom tester count, names, roles and tasks', () => {
  const input: LaunchInput = {
    target: { mode: 'url', url: 'http://localhost:3000' },
    modelRef: 'pi:fake/script',
    instructions: 'Check the whole app.',
    budgetUsd: 5,
    maxTokens: null,
    maxMinutes: 10,
    testers: 3,
    strategies: ['exploratory', 'edge-cases'],
    viewports: ['desktop', 'phone'],
    customTesters: [
      { name: 'Aria', role: 'Security auditor', strategy: 'edge-cases', viewport: 'desktop', task: 'Test auth checks' },
      { name: 'Devon', role: 'Checkout specialist', strategy: 'functional', viewport: 'phone', task: 'Test checkout' },
      { name: 'Sam' },
    ],
  };

  assert.doesNotThrow(() => launchInputSchema.parse(input));
  assert.throws(() => launchInputSchema.parse({ ...input, testers: 2 }));
  assert.throws(() => launchInputSchema.parse({ ...input, testers: MAX_TESTERS + 1, customTesters: undefined }));

  const plan = createLaunchPlan(input, 'http://localhost:3000');
  assert.deepEqual(
    plan.testers.map((tester) => ({
      name: tester.name,
      role: tester.role,
      strategy: tester.strategy,
      viewport: tester.viewport,
      task: tester.task,
    })),
    [
      {
        name: 'Aria',
        role: 'Security auditor',
        strategy: 'edge-cases',
        viewport: 'desktop',
        task: 'Test auth checks',
      },
      {
        name: 'Devon',
        role: 'Checkout specialist',
        strategy: 'functional',
        viewport: 'phone',
        task: 'Test checkout',
      },
      {
        name: 'Sam',
        role: 'First-time visitor',
        strategy: 'exploratory',
        viewport: 'desktop',
        task: undefined,
      },
    ],
  );
  assert.match(plan.command, /--tester=/);

  const largePlan = createLaunchPlan({ ...input, testers: 8, customTesters: undefined }, 'http://localhost:3000');
  assert.equal(largePlan.testers.length, 8);
  assert.equal(new Set(largePlan.testers.map((tester) => tester.name)).size, 8);
});

test('CLI --tester parser accepts JSON and Name:Role shorthand', () => {
  assert.deepEqual(parseTesterSpec('{"name":"Aria","role":"Auditor","task":"Check login"}'), {
    name: 'Aria',
    role: 'Auditor',
    task: 'Check login',
  });
  assert.deepEqual(parseTesterSpec('Aria:Security auditor'), { name: 'Aria', role: 'Security auditor' });
  assert.deepEqual(parseTesterSpec('Aria'), { name: 'Aria' });
});

test('firstPrompt includes custom role and task while keeping default prompt unchanged', () => {
  const session = { targetUrl: 'http://localhost:3000', testers: [] } as unknown as SessionSummary;
  const defaultTester = { id: 't1', name: 'Wren', role: 'First-time visitor', strategy: 'exploratory' } as Tester;
  const customTester = { id: 't2', name: 'Aria', role: 'Security auditor', strategy: 'exploratory' } as Tester;

  const baseline = firstPrompt(session, defaultTester, 'Explore the app.', '', '');
  assert.doesNotMatch(baseline, /Your role is/);
  assert.doesNotMatch(baseline, /Your specific task/);

  const custom = firstPrompt(session, customTester, 'Explore the app.', '', '', 'Check role permissions.');
  assert.match(custom, /Your role is "Security auditor"\./);
  assert.match(custom, /Your specific task: Check role permissions\./);

  const taskOnly = firstPrompt(session, customTester, '', '', '', 'Only test billing.');
  assert.match(taskOnly, /Only test billing\./);
  assert.doesNotMatch(taskOnly, /Your specific task:/);
});

test('custom testers receive distinct tasks and passwords in tasks are masked in storage', async (t) => {
  const promptsByTitle = new Map<string, string>();
  const { rpc, input, done } = await setup(t, async (call, options, prompt) => {
    if (!promptsByTitle.has(options.title)) promptsByTitle.set(options.title, prompt);
    const targetUrl = input.target.mode === 'url' ? input.target.url : '';
    await call('open', { url: targetUrl });
    await call('finish', { summary: 'done', journeys: [] });
  });

  const launched = await rpc('session.launch', {
    ...input,
    instructions: 'General check.',
    testers: 2,
    customTesters: [
      {
        name: 'Aria',
        role: 'Auth auditor',
        strategy: 'edge-cases',
        viewport: 'desktop',
        task: 'Sign in with password SecretTaskPass123 and check settings.',
      },
      {
        name: 'Devon',
        role: 'Mobile QA',
        strategy: 'responsive',
        viewport: 'phone',
        task: 'Check mobile navigation menu.',
      },
    ],
  });

  const finished = await done(launched.id);
  assert.deepEqual(
    finished.testers.map((tester) => ({ name: tester.name, role: tester.role, viewport: tester.viewport })),
    [
      { name: 'Aria', role: 'Auth auditor', viewport: 'desktop' },
      { name: 'Devon', role: 'Mobile QA', viewport: 'phone' },
    ],
  );

  // Stored task has password masked, while the model prompt received the real value.
  assert.match(finished.testers[0]!.task ?? '', /\[masked\]/);
  assert.doesNotMatch(finished.testers[0]!.task ?? '', /SecretTaskPass123/);
  assert.match(promptsByTitle.get('Probe Aria') ?? '', /SecretTaskPass123/);
  assert.match(promptsByTitle.get('Probe Aria') ?? '', /Your role is "Auth auditor"/);
  assert.match(promptsByTitle.get('Probe Devon') ?? '', /Check mobile navigation menu\./);
  assert.match(promptsByTitle.get('Probe Devon') ?? '', /Your role is "Mobile QA"/);
});

test('customized testers of a desktop app share its window size, and cannot be saved users', async () => {
  const input: LaunchInput = {
    target: { mode: 'electron', path: '/Users/me/app' },
    modelRef: 'pi:fake/script',
    instructions: '',
    budgetUsd: 5,
    maxTokens: null,
    maxMinutes: 10,
    testers: 1,
    strategies: ['exploratory'],
    viewports: ['phone'],
    customTesters: [{ name: 'Aria', strategy: 'responsive', viewport: 'phone', task: 'Check the notes.' }],
  };
  const plan = createLaunchPlan(input, 'electron:///Users/me/app');
  assert.equal(plan.testers[0]?.viewport, 'desktop');
  assert.equal(plan.testers[0]?.w, 1280);
  assert.match(plan.command, /--electron .*--tester=/);
  assert.doesNotMatch(plan.command, /viewport/);

  const jot = resolve(import.meta.dirname, '../../../fixtures/jot');
  const asUser = { ...input, customTesters: [{ signInAs: 'admin' }] };
  await assert.rejects(assertTargetUsable(`electron://${jot}`, true, asUser), /Saved users are for web apps/);

  const session = { targetUrl: 'electron:///Users/me/app', testers: [] } as unknown as SessionSummary;
  const tester = { id: 't1', name: 'Aria', role: 'Note taker', strategy: 'responsive' } as Tester;
  assert.match(
    firstPrompt(session, tester, '', '', '', 'Check the notes.'),
    /^Open the app\. Your role is "Note taker"\./,
  );
});
