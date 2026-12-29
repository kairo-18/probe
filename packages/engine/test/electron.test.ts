import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import type { LaunchInput, ReplayAction } from '@probe/contract';
import type { OpenTabOptions } from '../src/browser/browser-tab.ts';
import { findFadedCheck } from '../src/browser/faded-elements.ts';
import { toAppPath, toElectronAddress } from '../src/electron/electron-address.ts';
import { ElectronApps } from '../src/electron/electron-apps.ts';
import { findElectronApp } from '../src/electron/find-app.ts';
import { type Engine, startEngine } from '../src/engine/start-engine.ts';
import { createScriptedHarness, SCRIPTED_MODEL_REF, type TesterScript } from '../src/testing/scripted-harness.ts';
import { compactSnapshot } from '../src/tester/tools/compact-snapshot.ts';
import { copyJot, isSupported, JOT, listOwnFolders } from './electron-app.ts';

const options = { skip: !isSupported && 'macOS only', timeout: 90_000 };
const button = (name: string): ReplayAction => ({ do: 'click', target: { role: 'button', name } });
const note = (value: string): ReplayAction => ({
  do: 'fill',
  target: { role: 'textbox', name: 'New note' },
  value,
});
const OPEN: ReplayAction = { do: 'goto', path: '/' };

async function openApp(context: TestContext, folder = JOT, more: Partial<OpenTabOptions> = {}) {
  const apps = new ElectronApps();
  context.after(async () => {
    await apps.close();
    assert.deepEqual(listOwnFolders(), [], 'nothing is left on disk');
  });
  const targetUrl = toElectronAddress(folder);
  const messages: string[] = [];
  const open = () =>
    apps.open({
      targetUrl,
      viewport: { w: 1280, h: 800 },
      localOnly: true,
      instructions: '',
      onConsoleMessage: ({ level, message }) => messages.push(`${level} ${message}`),
      ...more,
    });
  return { tab: await open(), open, messages };
}

test('the address of a desktop app is where it is', () => {
  const address = toElectronAddress('/Users/me/My App');
  assert.equal(address, 'electron:///Users/me/My%20App');
  assert.equal(toAppPath(address), '/Users/me/My App');
});

test('a folder that cannot be started says what is missing', options, (context) => {
  assert.throws(() => findElectronApp('/nowhere'), /nothing at/);
  assert.throws(() => findElectronApp(join(JOT, 'main.cjs')), /not a file/);
  assert.throws(() => findElectronApp('/System/Applications/Calculator.app'), /not an Electron app/);
  assert.throws(() => findElectronApp(tmpdir()), /no package.json/);
  const unbuilt = copyJot(context, ['package.json', 'main.cjs', 'out/main.cjs']);
  assert.throws(() => findElectronApp(unbuilt), /out\/main.cjs.*Build the app first/);
  assert.equal(findElectronApp(JOT).name, 'Jot');
});

test('copies of an app do not share data, and open starts an empty one', options, async (context) => {
  const { tab, open } = await openApp(context);
  const other = await open();
  await tab.act(note('Only here'));
  await tab.act(button('Add note'));
  assert.match(await tab.page.innerText('body'), /1 still to do/);
  assert.match(await other.page.innerText('body'), /0 still to do/);
  await tab.act({ do: 'reload' });
  assert.match(await tab.page.innerText('body'), /1 still to do/, 'reload keeps the data');
  await tab.act(OPEN);
  assert.match(await tab.page.innerText('body'), /0 still to do/);
});

test('a tester follows windows, and nothing leaves the app', options, async (context) => {
  const { tab, messages } = await openApp(context);
  assert.deepEqual(
    await tab.page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, document.visibilityState]),
    [1280, 800, 1, 'visible'],
  );
  await tab.act(button('Preferences…'));
  assert.match(tab.page.url(), /preferences\.html$/);
  await tab.act({ do: 'select', target: { role: 'combobox', name: 'Text size' }, value: '18' });
  await tab.act(button('Done'));
  assert.match(tab.page.url(), /index\.html$/);
  await tab.act(button('Export…'));
  assert.equal(await tab.page.innerText('[role=status]'), 'Export cancelled.');
  await assert.rejects(tab.act({ do: 'press', key: 'Meta+c' }), /clipboard of the computer/);
  await tab.act(button('Help on the web'));
  assert.ok(messages.some((text) => /save a file \("Export notes"\).*cancelled/.test(text)));
  assert.ok(messages.some((text) => /asked the system to open https:\/\/example\.com\/jot-help/.test(text)));
});

test('an app that quits is an error, and a new copy takes over', options, async (context) => {
  const folder = copyJot(context, ['main.cjs', "shell.openExternal('https://example.com/jot-help')", 'app.exit(3)']);
  const { tab, messages } = await openApp(context, folder);
  await tab.act(note('Lost'));
  await tab.act(button('Add note'));
  await tab.act(button('Help on the web')).catch(() => {});
  assert.ok(messages.some((text) => text.startsWith('error Uncaught end of the app: The app quit by itself (code 3)')));
  assert.match(await tab.page.innerText('body'), /0 still to do/);
});

test('a window stays in the app, and off public addresses', options, async (context) => {
  const { tab } = await openApp(context);
  const isBlocked = await tab.page.evaluate(() =>
    fetch('http://93.184.215.14/').then(
      () => false,
      () => true,
    ),
  );
  assert.ok(isBlocked);
  await tab.page.evaluate(() => {
    document.querySelector('h1')!.innerHTML = '<a href="http://127.0.0.1:9/">Away</a>';
  });
  await assert.rejects(tab.act({ do: 'click', target: { role: 'link', name: 'Away' } }), /outside target origin/);
});

// ---------- the whole way: launch, report, replay ----------

const launchInput = (): LaunchInput => ({
  target: { mode: 'electron', path: JOT },
  instructions: 'Test it',
  strategies: ['exploratory'],
  viewports: ['phone'],
  modelRef: SCRIPTED_MODEL_REF,
  testers: 1,
  budgetUsd: 1,
  maxTokens: null,
  maxMinutes: 5,
});

async function waitForEnd(engine: Engine, id: string) {
  for (;;) {
    const session = await engine.rpc('session.get', { id });
    if (session.endedAt && !session.findings.some((finding) => finding.verification === 'Verifying')) return session;
    await sleep(200);
  }
}

const refOf = (page: string, name: RegExp) => {
  const line = page.split('\n').find((candidate) => name.test(candidate));
  return /ref=(e\d+)/.exec(line ?? '')![1]!;
};

/** Accepts a note of 41 characters, which the app says it does not. */
const reportLongNote: TesterScript = async (callTool) => {
  const page = await callTool('open', { url: '/' });
  await callTool('type', { ref: refOf(page, /textbox "New note"/), value: 'x'.repeat(41) });
  await callTool('click', { ref: refOf(page, /button "Add note"/) });
  await callTool('report_bug', {
    from_step: 0,
    steps: ['Add a note of 41 characters'],
    actual: 'The note is added.',
    expected: 'A note has 1 to 40 characters.',
    checks: [{ type: 'textVisible', text: 'x'.repeat(41) }],
    title: 'A note of 41 characters is accepted',
    severity: 'Medium',
  });
  await callTool('finish').catch(() => callTool('finish'));
};

test('a bug in a desktop app is verified, and gone in a fixed build', options, async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'probe-electron-'));
  const engine = await startEngine({ dataDir, harnesses: [createScriptedHarness(reportLongNote)] });
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
    assert.deepEqual(listOwnFolders(), []);
  });
  const input = launchInput();
  const plan = await engine.rpc('session.plan', input);
  assert.match(plan.command, new RegExp(`^probe run --electron '?${JOT}`));
  assert.equal(plan.testers[0]!.viewport, 'desktop', 'a desktop app does not run on a phone');
  await assert.rejects(engine.rpc('session.launch', { ...input, signInAs: ['Admin'] }), /for web apps/);

  const { id, projectId } = await engine.rpc('session.launch', input);
  const session = await waitForEnd(engine, id);
  const [finding] = session.findings;
  assert.equal(finding?.verification, 'Verified', finding?.verificationNote ?? session.testers[0]!.statusReason ?? '');
  assert.equal(finding.path, '/index.html');
  assert.ok(finding.screenshot);
  const { projects } = await engine.rpc('app.bootstrap', {});
  assert.deepEqual(
    projects.map((project) => [project.id, project.name, project.kind, project.path]),
    [[projectId, 'Jot', 'project', JOT]],
  );

  const fixed = copyJot(context, ['index.js', 'if (!text)', 'if (!text || text.length > 40)']);
  const result = await engine.rpc('finding.verify', { id: finding.id, url: toElectronAddress(fixed) });
  assert.deepEqual(result.replays, { planned: 3, completed: 3, reproduced: 0 });
  assert.equal(result.verification, 'No longer reproduces');
  await assert.rejects(engine.rpc('finding.verify', { id: finding.id, url: 'http://localhost:1' }), /same kind of app/);
});

/** Reports the same after many steps that the bug does not need, then again after a short way. */
const reportAfterDetour: TesterScript = async (callTool) => {
  let page = await callTool('open', { url: '/' });
  const field = () => refOf(page, /textbox "New note"/);
  for (let index = 0; index < 25; index++) await callTool('type', { ref: field(), value: 'detour ' + index });
  const addLongNote = async () => {
    page = await callTool('read_page');
    await callTool('type', { ref: field(), value: 'x'.repeat(41) });
    await callTool('click', { ref: refOf(page, /button "Add note"/) });
  };
  const report = {
    from_step: 0,
    steps: ['Add a note of 41 characters'],
    actual: 'The note is added.',
    expected: 'A note has 1 to 40 characters.',
    checks: [{ type: 'textVisible', text: 'x'.repeat(41) }],
    title: 'A note of 41 characters is accepted',
    severity: 'Medium',
  };
  await addLongNote();
  const refusal = await callTool('report_bug', report).catch(String);
  assert.match(refusal, /28 actions since the last open/);
  page = await callTool('open', { url: '/' });
  const openStep = Number(/^Step (\d+)/.exec(page)![1]);
  await addLongNote();
  await callTool('report_bug', { ...report, from_step: openStep });
  await callTool('finish').catch(() => callTool('finish'));
};

test('a report after a long sequence is sent back once for a short one', options, async (context) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'probe-electron-'));
  const engine = await startEngine({ dataDir, harnesses: [createScriptedHarness(reportAfterDetour)] });
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const { id } = await engine.rpc('session.launch', launchInput());
  const session = await waitForEnd(engine, id);
  assert.equal(session.findings.length, 1, session.testers[0]!.statusReason ?? '');
  assert.equal(session.findings[0]!.repro.actions.length, 3);
  assert.equal(session.findings[0]!.verification, 'Verified');
});

test('what the app shows faded does not count as visible', options, async (context) => {
  const { tab } = await openApp(context);
  const target = { role: 'button', name: 'Export…' };
  const checks = [{ type: 'elementState' as const, target, state: 'visible' as const }];
  assert.equal(await findFadedCheck(tab.page, checks), null);
  await tab.page.evaluate(() => {
    document.querySelector('nav')!.style.opacity = '0.12';
  });
  assert.deepEqual(await findFadedCheck(tab.page, checks), checks[0]);
});

test('a key that is a comma reaches the tester of a desktop app', () => {
  const snapshot = '- generic [ref=e1]: Settings\n- generic [ref=e2]: ","';
  assert.match(compactSnapshot(snapshot, '', true), /","/);
  assert.doesNotMatch(compactSnapshot(snapshot), /","/);
});
