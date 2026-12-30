/**
 * The Android screens in a real browser. The engine's answers are written here: no emulator, no engine, no model.
 * It checks what the UI sends and shows, not that Android testing works.
 *   node test/visual/android.ts          screenshots in test/visual/out/android/
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Finding, ModelInfo, Project, ServerMessage, SessionDetail, SessionSummary } from '@probe/contract';
import { type Page, chromium, type WebSocketRoute } from 'playwright-core';
import { build, preview } from 'vite';
import { DEFAULT_SETTINGS } from '../../src/state/data.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = fileURLToPath(new URL('./out/android/', import.meta.url));
mkdirSync(out, { recursive: true });
await build({ root, logLevel: 'warn' });
const server = await preview({ root, logLevel: 'warn', preview: { port: 0, host: '127.0.0.1' } });
const browser = await chromium.launch();

const now = Date.now();
const androidProject: Project = {
  id: 'project-android',
  name: 'dev.probe.sample',
  url: 'android://dev.probe.sample/signer',
  kind: 'url',
  path: null,
  startCommand: null,
  createdAt: now,
  signIns: [],
};
const webProject: Project = {
  ...androidProject,
  id: 'project-web',
  name: 'web-shop',
  url: 'http://localhost:3000',
  kind: 'project',
};
const modelOf = (modelId: string, billing: ModelInfo['billing']): ModelInfo => ({
  ref: 'opencode:' + modelId,
  harness: 'opencode',
  providerId: 'sample',
  modelId,
  label: modelId,
  vision: true,
  billing,
  billingLabel: billing === 'api' ? 'Your API key, billed per use' : 'Sample subscription',
  policy: 'ok',
  policyNote: null,
});
const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 };

function createSession(modelRef: string, isRunning: boolean): SessionSummary {
  return {
    android: { packageName: 'dev.probe.sample', digest: 'digest', signer: 'signer' },
    id: 'session-android',
    projectId: androidProject.id,
    projectName: androidProject.name,
    name: 'Check that id/items shows “Items: 1”',
    targetUrl: androidProject.url,
    instructions: 'Add items',
    createdAt: now,
    endedAt: isRunning ? null : now,
    endReason: isRunning ? null : 'completed',
    modelRef,
    modelLabel: 'Android check',
    billing: 'local',
    budgetUsd: 1,
    maxTokens: null,
    maxMinutes: 10,
    strategies: ['functional'],
    viewports: ['phone'],
    bugCount: isRunning ? 0 : 1,
    testers: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        index: 0,
        name: 'Wren',
        role: 'Android tester',
        strategy: 'functional',
        viewport: 'phone',
        w: 1080,
        h: 2400,
        modelLabel: 'Android check',
        status: isRunning ? 'running' : 'done',
        statusReason: null,
        clockMs: 4000,
        clockAt: now,
        now: '',
        usage,
        hasFrames: false,
      },
    ],
  };
}

function createDetail(session: SessionSummary): SessionDetail {
  const testerId = session.testers[0]!.id;
  const finding: Finding = {
    android: {
      actions: [{ kind: 'tap', target: 'id/add' }],
      check: { target: 'id/items', expected: 'Items: 1' },
    },
    id: 'finding-1',
    label: 'F1',
    sessionId: session.id,
    testerId,
    testerName: 'Wren',
    eventId: 'event-1',
    k: 1,
    t: 2000,
    title: 'Unexpected text on id/items',
    severity: 'Medium',
    verification: 'Verified',
    replays: { reproduced: 3, completed: 3, planned: 3 },
    runsText: '3 of 3 replays',
    triage: 'open',
    sentHistory: [],
    path: 'dev.probe.sample',
    note: 'id/items',
    expected: 'Items: 1',
    actual: 'Items: 2',
    steps: ['Open dev.probe.sample', 'Tap id/add', 'Check id/items'],
    evidence: ['id/items showed Items: 2'],
    where: null,
    viewport: { w: 1080, h: 2400 },
    screenshot: null,
    box: null,
    repro: { actions: [], checks: [] },
    verificationNote: null,
    mapNodeId: null,
    createdAt: now,
  };
  const step = {
    testerId,
    kind: 'act' as const,
    detail: '',
    ok: true,
    url: 'android://dev.probe.sample',
    path: 'dev.probe.sample',
    box: null,
    pointer: null,
    screenshot: null,
    tool: { name: 'tap', input: { target: 'id/add' }, result: 'done', durationMs: 10 },
    findingId: null,
    mapNodeId: null,
  };
  return {
    ...session,
    events: [
      { ...step, id: 'event-0', k: 0, t: 1000, verb: 'open', target: 'dev.probe.sample' },
      { ...step, id: 'event-1', k: 1, t: 2000, verb: 'tap', target: 'id/add' },
    ],
    console: [],
    network: [],
    steers: [],
    findings: session.endedAt ? [finding] : [],
    map: { nodes: [], edges: [], journeys: [], coverage: { pagesTested: 0, pagesKnown: 0 } },
  };
}

type Answers = Record<string, (params: never) => unknown>;
interface Opened {
  page: Page;
  /** What the UI asked for, by method. */
  asked: { method: string; params: Record<string, unknown> }[];
  push: (message: ServerMessage) => void;
}

/** Opens the UI on an engine that has these sessions. */
async function open({
  sessions = [],
  answers = {},
  androidEnabled = true,
  width = 1440,
}: {
  sessions?: SessionSummary[];
  answers?: Answers;
  androidEnabled?: boolean;
  width?: number;
}): Promise<Opened> {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (error) => {
    throw error;
  });
  // Stands in for the desktop shell's file picker.
  await page.addInitScript(() => {
    const ignore = () => {};
    (window as unknown as { probe: object }).probe = {
      platform: 'darwin',
      chooseApk: () => Promise.resolve('/builds/chosen-debug.apk'),
      onEngine: ignore,
      onOpenFinding: ignore,
      onOpenSession: ignore,
      onDeepLink: ignore,
      notify: ignore,
    };
  });
  const asked: Opened['asked'] = [];
  let socket: WebSocketRoute | undefined;
  await page.routeWebSocket(/127\.0\.0\.1:9\/ws/, (route) => {
    socket = route;
  });
  const allAnswers: Answers = {
    'app.bootstrap': () => ({
      version: '0',
      projects: [webProject, androidProject],
      sessions,
      settings: DEFAULT_SETTINGS,
      storageBytes: 0,
      ...(androidEnabled ? { androidEnabled } : {}),
    }),
    'harness.list': () => ({
      harnesses: [
        {
          id: 'opencode',
          label: 'OpenCode',
          path: '/bin/opencode',
          version: '1',
          status: 'ready',
          detail: '',
          models: [modelOf('included', 'subscription'), modelOf('billed', 'api')],
        },
      ],
      fixAgents: [],
    }),
    'project.bugs': () => [],
    'regression.list': () => [],
    'session.plan': () => ({ testers: [], estimateUsd: null, command: 'probe run' }),
    'session.get': ({ id }: { id: string }) => createDetail(sessions.find((session) => session.id === id)!),
    ...answers,
  };
  await page.route(/127\.0\.0\.1:9\/rpc/, async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const { method, params } = route.request().postDataJSON() as Opened['asked'][number];
    asked.push({ method, params });
    try {
      const result = await allAnswers[method]!(params as never);
      return await route.fulfill({ json: { ok: true, result }, headers });
    } catch (error) {
      const message = (error as Error).message;
      return route.fulfill({ json: { ok: false, error: { code: 'refused', message } }, headers });
    }
  });
  await page.goto(server.resolvedUrls!.local[0] + '?fresh&engine=http://127.0.0.1:9&token=token');
  await page.locator('main [role=tabpanel], main form').first().waitFor();
  return { page, asked, push: (message) => socket!.send(JSON.stringify(message)) };
}

const paramsOf = ({ asked }: Opened, method: string) =>
  asked.filter((request) => request.method === method).map((request) => request.params);
const chooseAndroid = (page: Page) => page.getByRole('button', { name: 'Android app, preview' }).click();

const checks: Record<string, () => Promise<void>> = {
  async 'without the preview, New session is about web apps only'() {
    const { page } = await open({ androidEnabled: false });
    await page.getByText('Testers use').waitFor();
    assert.equal(await page.getByText('Android').count(), 0);
  },
  async 'written steps are launched in order, without a model, and the session opens'() {
    const running = createSession('android:journey', true);
    const sessions: SessionSummary[] = [];
    const opened = await open({
      sessions,
      answers: {
        'android.launch': () => {
          sessions.push(running);
          return running;
        },
      },
    });
    const { page } = opened;
    await chooseAndroid(page);
    await page.getByRole('button', { name: 'Written steps' }).click();
    await page.screenshot({ path: out + '1-form.png' });
    await page.getByRole('button', { name: /^Run check/ }).click();
    await page.getByText('Choose the APK of a development build.').waitFor();
    assert.equal(paramsOf(opened, 'android.launch').length, 0);

    await page.getByRole('button', { name: 'Choose APK…' }).click();
    assert.equal(await page.getByLabel('APK path').inputValue(), '/builds/chosen-debug.apk');
    await page.getByLabel('APK path').fill('/builds/app-debug.apk');
    await page.getByLabel('Ports of local servers').fill('3000');
    await page.getByLabel('Control to tap in step 1').fill('Second');
    await page.getByRole('button', { name: 'Add step' }).click();
    await page.getByLabel('Control to tap in step 2').fill('id/add');
    await page.getByRole('button', { name: 'Move step 2 up' }).click();
    await page.getByRole('button', { name: 'Add step' }).click();
    await page.getByRole('group', { name: 'Action of step 3' }).getByRole('button', { name: 'Swipe' }).click();
    await page.getByRole('group', { name: 'Direction of step 3' }).getByRole('button', { name: 'left' }).click();
    await page.getByRole('button', { name: 'Add step' }).click();
    await page.getByRole('group', { name: 'Action of step 4' }).getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Field to type into in step 4').fill('id/name');
    await page.getByLabel('Control to read').fill('id/items');
    await page.getByLabel('Exact text it should show').fill('Items: 1');
    await page.keyboard.press('Control+Enter');
    await page.getByText('Enter what step 4 types').waitFor();
    await page.getByLabel('Text to type in step 4').fill('Milk');
    // Transitions end first, or the picture shows the previous choice.
    await page.waitForTimeout(300);
    await page.screenshot({ path: out + '2-steps.png' });
    await page.keyboard.press('Control+Enter');
    await page.getByText('launched against dev.probe.sample').waitFor();
    assert.deepEqual(paramsOf(opened, 'android.launch'), [
      {
        apk: '/builds/app-debug.apk',
        maxMinutes: 10,
        localPorts: [3000],
        instructions: 'Check that id/items shows “Items: 1”',
        journey: {
          actions: [
            { kind: 'tap', target: 'id/add' },
            { kind: 'tap', target: 'Second' },
            { kind: 'swipe', direction: 'left' },
            { kind: 'type', target: 'id/name', text: 'Milk' },
          ],
          check: { target: 'id/items', expected: 'Items: 1' },
        },
      },
    ]);

    // Live: what a browser has is not there, and nobody listens to messages.
    await page.getByText('is following the written steps').waitFor();
    assert.deepEqual(await page.getByLabel('Session views').getByRole('tab').allTextContents(), [
      'Live',
      'Replay',
      'Findings',
    ]);
    for (const name of ['All testers', 'Toggle console and network panel', 'Send'])
      assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name);
    for (const key of ['4', 'g', ']']) await page.keyboard.press(key);
    assert.match((await page.locator('header [aria-selected=true]').textContent())!, /Live/);
    assert.equal(await page.getByText('No requests yet.').count(), 0);
    await page.screenshot({ path: out + '3-live.png' });
    await page.getByRole('button', { name: 'Pause Wren' }).click();
    await page.waitForTimeout(100);
    assert.equal(paramsOf(opened, 'session.pause').length, 1);

    const androidSites: SessionSummary['androidSites'] = [
      { host: 'api.example.com', port: 443, outcome: 'reached' },
      { host: '192.168.1.1', port: 80, outcome: 'blocked' },
    ];
    opened.push({ type: 'session', session: { ...createSession('android:journey', false), androidSites } });
    await page.getByText('Run complete').first().waitFor();
    assert.equal(await page.getByText('known pages').count(), 0);
    await page.keyboard.press('2');
    assert.deepEqual(await page.getByLabel('Step inspector').getByRole('tab').allTextContents(), [
      'Screenshots',
      'Tool call',
    ]);
    // The steps of this launch come back for a rerun.
    await page.keyboard.press('3');
    await page.getByText('2 connections to sites').click();
    await page.getByText('192.168.1.1:80 blocked by Probe').waitFor();
    await page.screenshot({ path: out + '10-sites.png' });
    await page.getByRole('button', { name: 'Set up rerun' }).click();
    assert.equal(await page.getByLabel('APK path').inputValue(), '/builds/app-debug.apk');
    assert.equal(await page.getByLabel('Control to tap in step 2').inputValue(), 'Second');
  },
  async 'someone signs in once, after a refusal too, and the run is as that user'() {
    let isRefused = true;
    let endWindow = () => {};
    let project = androidProject;
    const user = {
      id: 'user-ana',
      name: 'Ana',
      savedAt: now,
      android: { localPorts: [4100], hasInternet: true, isAccountChecked: true, buildDigest: 'digest' },
    };
    const running = createSession('android:journey', true);
    const sessions: SessionSummary[] = [];
    const opened = await open({
      sessions,
      answers: {
        'android.signIn.open': () => project,
        'android.signIn.closed': () => new Promise((resolve) => (endWindow = () => resolve(null))),
        'android.signIn.save': async () => {
          await new Promise((resolve) => setTimeout(resolve, 300));
          if (isRefused) throw Error('The app asks for a password when it starts again.');
          project = { ...androidProject, signIns: [user] };
          endWindow();
          return project;
        },
        'android.launch': () => {
          sessions.push(running);
          return running;
        },
      },
    });
    const { page } = opened;
    await chooseAndroid(page);
    await page.getByLabel('Name of the user').fill('Ana');
    await page.getByRole('button', { name: 'Sign in…' }).click();
    await page.getByText('Choose the APK of a development build.').waitFor();
    await page.getByLabel('APK path').fill('/builds/app-debug.apk');
    await page.getByLabel('Ports of local servers').fill('4100');
    await page.getByRole('switch', { name: 'Allow internet' }).click();
    await page.getByLabel('Name of the user').press('Enter');
    await page.getByText('Sign in as Ana in the emulator window').waitFor();
    await page.getByLabel(/Text on that screen/).fill(' ana@example.test ');
    await page.waitForTimeout(300);
    await page.screenshot({ path: out + '8-sign-in-window.png' });
    await page.getByRole('button', { name: 'Save sign-in' }).click();
    await page.getByText('starting the app three times').waitFor();
    await page.getByRole('alert').getByText('asks for a password').waitFor();
    assert.equal(await page.getByLabel(/Text on that screen/).inputValue(), ' ana@example.test ');
    isRefused = false;
    await page.getByRole('button', { name: 'Save sign-in' }).click();
    await page.getByText('in dev.probe.sample.').waitFor();
    assert.deepEqual(paramsOf(opened, 'android.signIn.open'), [
      { apk: '/builds/app-debug.apk', localPorts: [4100], hasInternet: true, name: 'Ana' },
    ]);
    assert.deepEqual(paramsOf(opened, 'android.signIn.save').at(-1), { accountText: 'ana@example.test' });
    const used = page.getByRole('switch', { name: 'Test as Ana' });
    assert.equal(await used.getAttribute('aria-checked'), 'true');
    // The network comes back with the user.
    const internet = page.getByRole('switch', { name: 'Allow internet' });
    await used.click();
    await internet.click();
    assert.equal(await internet.getAttribute('aria-checked'), 'false');
    await page.getByLabel('Ports of local servers').fill('');
    await used.click();
    assert.equal(await page.getByLabel('Ports of local servers').inputValue(), '4100');
    assert.equal(await internet.getAttribute('aria-checked'), 'true');
    await page.waitForTimeout(300);
    await page.screenshot({ path: out + '9-saved-user.png' });
    await page.getByRole('button', { name: 'Written steps' }).click();
    await page.getByLabel('Control to tap in step 1').fill('id/add');
    await page.getByLabel('Control to read').fill('id/items');
    await page.getByLabel('Exact text it should show').fill('Items: 1');
    await page.getByRole('button', { name: /^Run check/ }).click();
    await page.getByText('launched against').waitFor();
    const [launched] = paramsOf(opened, 'android.launch') as { signInId?: string }[];
    assert.equal(launched!.signInId, 'user-ana');
  },
  async 'an AI tester gets instructions and an included model, never a billed one'() {
    const running = createSession('opencode:included', true);
    const sessions: SessionSummary[] = [];
    let isRefused = true;
    const opened = await open({
      sessions,
      answers: {
        'android.launch': () => {
          if (isRefused) throw Error('This build is not debuggable.');
          sessions.push(running);
          return running;
        },
        'session.steer': ({ text }: { text: string }) => ({
          id: 'note-1',
          testerId: running.testers[0]!.id,
          k: 1,
          t: 2000,
          text,
          status: 'queued',
        }),
      },
    });
    const { page } = opened;
    await chooseAndroid(page);
    // Like the web form, it asks for a prompt first. Nobody has to name controls.
    await page.getByLabel('Testing instructions').waitFor();
    assert.equal(await page.getByLabel('Control to tap in step 1').count(), 0);
    await page.getByLabel('APK path').fill('/builds/app-debug.apk');
    await page.getByLabel('Testing instructions').fill('Add items');
    await page.getByRole('button', { name: 'Change model' }).click();
    await page.getByRole('option', { name: /billed/ }).click();
    await page.getByRole('button', { name: /^Launch tester/ }).click();
    await page.getByRole('alert').getByText('no budget limit').waitFor();
    assert.equal(paramsOf(opened, 'android.launch').length, 0);

    await page.getByRole('option', { name: /included/ }).click();
    await page.getByRole('button', { name: /^Launch tester/ }).click();
    await page.getByRole('alert').getByText('not debuggable').waitFor();
    await page.screenshot({ path: out + '4-explore-refused.png' });
    assert.equal(await page.getByText('launched against').count(), 0);
    isRefused = false;
    await page.getByRole('button', { name: /^Launch tester/ }).click();
    await page.getByText('launched against').waitFor();
    assert.deepEqual(paramsOf(opened, 'android.launch').at(-1), {
      apk: '/builds/app-debug.apk',
      maxMinutes: 10,
      instructions: 'Add items',
      modelRef: 'opencode:included',
    });
    await page.getByLabel('Message Wren').fill('Try the back button');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByText('Try the back button').waitFor();
  },
  async 'a bug is compared on another build without changing it'() {
    const session = createSession('android:journey', false);
    const finding = createDetail(session).findings[0]!;
    let isEmulatorMissing = true;
    const opened = await open({
      sessions: [session],
      answers: {
        'android.verify': () => {
          if (isEmulatorMissing) throw Error('The emulator did not start.');
          return {
            ...finding,
            verification: 'No longer reproduces',
            runsText: '0 of 3 replays',
            replays: { planned: 3, completed: 3, reproduced: 0 },
          };
        },
      },
    });
    const { page } = opened;
    const form = page.getByRole('form', { name: 'Compare another build' });
    for (const name of ['Check fix', 'Verify again', 'Send to coding agent', 'View coverage'])
      assert.equal(await page.getByRole('button', { name }).count(), 0, name);
    await page.keyboard.press('s');
    assert.equal(paramsOf(opened, 'finding.agentPrompt').length, 0);

    await form.getByRole('button', { name: 'Replay on this build' }).click();
    await form.getByText('Choose the APK of a development build.').waitFor();
    await form.getByLabel('APK path').fill('/builds/fixed-debug.apk');
    await form.getByRole('button', { name: 'Replay on this build' }).click();
    await form.getByText('The emulator did not start.').waitFor();
    assert.equal(await form.getByText('No longer reproduces').count(), 0);
    isEmulatorMissing = false;
    await form.getByRole('button', { name: 'Replay on this build' }).click();
    await form.getByText('No longer reproduces, 0 of 3 replays.').waitFor();
    assert.deepEqual(paramsOf(opened, 'android.verify').at(-1), { id: 'finding-1', apk: '/builds/fixed-debug.apk' });
    await page.locator('article').getByText('Verified, 3 of 3 replays').waitFor();
    assert.equal(paramsOf(opened, 'finding.verify').length, 0);
    await page.screenshot({ path: out + '5-compare.png' });

    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Export', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /regression check/i }).count(), 0);
  },
  async 'Android projects stay out of the web form, and have no web settings'() {
    const session = createSession('android:journey', false);
    const { page } = await open({ sessions: [session] });
    await page.keyboard.press('n');
    await page
      .locator('[data-field=target]')
      .getByRole('button', { name: /web-shop/ })
      .waitFor();
    assert.equal(await page.locator('[data-field=target]').getByText('dev.probe.sample').count(), 0);
    await page.getByRole('button', { name: 'All bugs' }).click();
    await page.getByRole('heading', { name: 'dev.probe.sample' }).first().waitFor();
    assert.equal(await page.getByRole('tab', { name: /Regression checks/ }).count(), 0);
    await page.getByRole('button', { name: 'Edit project' }).click();
    await page.getByLabel('Project name').waitFor();
    assert.equal(await page.getByLabel('App URL').count(), 0);
    await page.keyboard.press('Escape');
    await page.locator('main').getByRole('button', { name: 'New session' }).click();
    await page.getByLabel('APK path').waitFor();
  },
  async 'only a completed run says that the check passed'() {
    const passed = { ...createSession('android:journey', false), bugCount: 0 };
    const withoutBugs = (session: SessionSummary) => ({ ...createDetail(session), findings: [] });
    const { page } = await open({ sessions: [passed], answers: { 'session.get': () => withoutBugs(passed) } });
    await page.getByText('The check passed').waitFor();
    const failed: SessionSummary = { ...passed, endReason: 'error' };
    const other = await open({ sessions: [failed], answers: { 'session.get': () => withoutBugs(failed) } });
    await other.page.getByText('does not show whether the app works').waitFor();
    assert.equal(await other.page.getByText('The check passed').count(), 0);
  },
  async 'the form fits a narrow window'() {
    const { page } = await open({ width: 480 });
    await chooseAndroid(page);
    const overflow = await page.locator('.ask').evaluate((form) => form.scrollWidth - form.clientWidth);
    assert.ok(overflow <= 0, overflow + ' px too wide');
    await page.screenshot({ path: out + '6-narrow.png' });
  },
};

let failedCount = 0;
await Promise.all(
  Object.entries(checks).map(async ([name, check]) => {
    try {
      await check();
      console.log('✔ ' + name);
    } catch (error) {
      failedCount++;
      console.log('✖ ' + name + '\n' + (error as Error).message);
    }
  }),
);
await browser.close();
await server.close();
process.exit(failedCount ? 1 : 0);
