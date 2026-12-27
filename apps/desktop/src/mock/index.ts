import { createElement, type ReactNode } from 'react';
import type { Settings } from '@probe/contract';
import { type Listener, type ProbeClient, RpcFailure } from '../api/client.ts';
import { DEFAULT_SETTINGS } from '../state/data.ts';
import { openRecordingLink } from '../state/navigation.ts';
import { type MockWorld, stepsTaken } from './mock-world.ts';
import { measurePages, parsePicture } from './page-layout.ts';
import { advanceOneSecond } from './playback.ts';
import { reportFinding } from './recording.ts';
import { createMockRpc } from './rpc.ts';
import { sampleProjects, sampleSessions } from './sample-sessions.ts';
import { buildScripts, listScriptedPages } from './scripts.ts';
import { Skerry } from './Skerry.tsx';

const DRAFT_INSTRUCTIONS =
  'Book a ferry crossing the way a first-time visitor would, from search to confirmation. Then try to break the passenger, date and vehicle limits, and check the whole flow on a phone.';

/**
 * The prototype's scripted demo behind the same interface as the engine.
 * ?mock            plays by itself, one second per second (&speed=4 for faster)
 * &paused          only moves when window.probeMock.advance(seconds) is called
 * &late            starts from the later state used by the Replay, Findings and Map artboards
 * &theme=light     &state=empty|noharness|signedout|starting|lost|failed|zero|subscription|unverified  &passes=140
 */
export async function createMock(query: URLSearchParams): Promise<ProbeClient> {
  let listener: Listener | null = null;
  const world = await createWorld(query, (message) => listener?.message(message));
  const player = createPlayer(world, Number(query.get('speed') ?? 1));
  const rpc = createMockRpc(world, player.play);

  exposeControls({
    ...player,
    rpc,
    lose: () => listener?.status('lost'),
    restore: () => listener?.status('open'),
    open: openRecordingLink,
  });
  if (!query.has('paused')) player.play();

  return {
    async call(method, params) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (world.scenario === 'starting') return new Promise(() => {});
      // Copies, as over the wire.
      return structuredClone(await rpc[method](params));
    },
    connect(newListener) {
      listener = newListener;
      setTimeout(() => {
        newListener.status('open');
        if (world.scenario === 'lost') setTimeout(() => newListener.status('lost'), 300);
      }, 0);
    },
    now: () => world.now,
    artifactUrl: () => '',
    readRange: () => Promise.reject(new RpcFailure('mock', 'The mock has no recorded frames.')),
    watchTester: () => () => {},
    picture: createPictureCache(),
    draft: { instructions: DRAFT_INSTRUCTIONS },
  };
}

async function createWorld(query: URLSearchParams, push: MockWorld['push']): Promise<MockWorld> {
  const scenario = query.get('state') ?? '';
  const passes = Number(query.get('passes') ?? 4);
  const scripts = buildScripts(passes);
  // Every pass shows the same pages, so one is enough to measure.
  const findBox = await measurePages(listScriptedPages(buildScripts(1)));
  const now = Date.now();
  let lastId = 0;
  const world: MockWorld = {
    scenario,
    scripts,
    findBox,
    now,
    projects: scenario === 'empty' ? [] : sampleProjects(now),
    sessions: sampleSessions(scripts, { scenario, isLate: query.has('late'), passes, now }),
    settings: createSettings(query, scenario),
    signInProjectId: '',
    signInUserName: '',
    onSignInClosed: () => {},
    createId: (prefix) => prefix + ++lastId,
    push,
  };
  addFindingsSoFar(world);
  return world;
}

function createSettings(query: URLSearchParams, scenario: string): Settings {
  let modelRef: string | null = 'opencode:anthropic/claude-sonnet-5-6';
  if (query.has('nodefault')) modelRef = null;
  if (scenario === 'subscription') modelRef = 'opencode:opencode-go/glm-5';
  return {
    ...DEFAULT_SETTINGS,
    theme: query.get('theme') === 'light' ? 'light' : 'dark',
    recordingsDir: '~/Probe/recordings',
    harness: 'opencode',
    modelRef,
  };
}

/** The sessions start in the middle: these bugs were found before. */
function addFindingsSoFar(world: MockWorld): void {
  for (const session of world.sessions)
    for (const tester of session.testers)
      for (const step of stepsTaken(world, tester)) reportFinding(world, session, tester, step);
}

function createPlayer(world: MockWorld, speed: number) {
  let timer: ReturnType<typeof setInterval> | undefined;
  return {
    consoleError: () => {
      const session = world.sessions[0]!;
      world.push({
        type: 'console',
        sessionId: session.id,
        entry: {
          id: crypto.randomUUID(),
          testerId: session.testers[0]!.id,
          k: 0,
          t: 0,
          level: 'error',
          message: 'Test error',
          source: 'test',
        },
      });
    },
    /** An action whose step has not come yet, `stepsAhead` steps after the last one. */
    startAction: (testerIndex: number, stepsAhead = 1) => {
      const session = world.sessions[0]!;
      const tester = session.testers[testerIndex]!;
      const action = { testerId: tester.id, k: stepsTaken(world, tester).length + stepsAhead, remark: '' };
      const box = { x: 100, y: 200, w: 200, h: 60 };
      world.push({
        type: 'action',
        sessionId: session.id,
        action: { ...action, verb: 'click', target: 'Test button', box },
      });
    },
    advance: (seconds: number) => {
      for (let second = 0; second < seconds; second++) advanceOneSecond(world);
    },
    play: () => {
      timer ??= setInterval(() => advanceOneSecond(world), 1000 / speed);
    },
    pause: () => {
      clearInterval(timer);
      timer = undefined;
    },
  };
}

/** For the visual tests and the browser console. */
function exposeControls(controls: object): void {
  (window as unknown as { probeMock: object }).probeMock = controls;
}

/** Draws "screenshots" with the sample app. The same picture is the same element, so React keeps it. */
function createPictureCache() {
  const pictures = new Map<string, ReactNode>();
  return (file: string): ReactNode => {
    if (!pictures.has(file)) pictures.set(file, createElement(Skerry, parsePicture(file)));
    return pictures.get(file);
  };
}
