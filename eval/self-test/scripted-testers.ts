import { setTimeout as sleep } from 'node:timers/promises';
import type { SessionOptions } from '../../packages/engine/src/harness/harness-adapter.ts';
import type { CallTool, TesterScript } from '../../packages/engine/src/testing/scripted-harness.ts';

/** Slow enough to watch, and to pause or write to a tester. */
const PAUSE_BETWEEN_STEPS_MS = 450;

/** What a scripted tester knows while it works. */
interface Progress {
  callTool: CallTool;
  /** The page as it last saw it. */
  page: string;
  /** Number of the last open step. */
  entryStep: number;
}
type Step = (progress: Progress) => Promise<unknown>;

/** The stand-in for a model: each tester plays its own part on the sample site, the same every time. */
export const testSampleSite: TesterScript = async (callTool, options) => {
  const steps = stepsOf(options);
  const session = sessions.get(options) ?? { done: 0, progress: { callTool, page: '', entryStep: 0 } };
  sessions.set(options, session);
  // A step that a pause refused is done again when the tester goes on.
  while (session.done < steps.length) {
    await steps[session.done]?.(session.progress);
    session.done++;
    options.onUsage({
      inputTokens: session.done * 1200,
      outputTokens: session.done * 90,
      cacheReadTokens: session.done * 5400,
      costUsd: 0,
    });
    await sleep(PAUSE_BETWEEN_STEPS_MS);
  }
};
const sessions = new WeakMap<SessionOptions, { done: number; progress: Progress }>();

function stepsOf({ title }: SessionOptions) {
  const parts: Record<string, Step[]> = {
    'Probe Wren': [...reportEarlyReturn, ...look('/fares', '/help'), finish],
    'Probe Otis': [...reportUnknownBooking, ...look('/timetable'), ...lookUpBooking, finish],
    'Probe Juno': [...reportHiddenButton, ...look('/', '/help'), finish],
  };
  return parts[title] ?? [...look('/', '/timetable', '/fares', '/help'), finish];
}

const say =
  (text: string): Step =>
  ({ callTool }) =>
    callTool('note', { text });

const open =
  (url: string): Step =>
  async (progress) => {
    progress.page = await progress.callTool('open', { url });
    progress.entryStep = Number(/^Step (\d+)/.exec(progress.page)?.[1] ?? 0);
  };

/** Uses the control on the line of the page that fits. */
const use =
  (toolName: string, line: RegExp, input: Record<string, string> = {}): Step =>
  async (progress) => {
    progress.page = await progress.callTool('read_page');
    const ref = /ref=((?:f\d+)?e\d+)/.exec(progress.page.split('\n').find((text) => line.test(text)) ?? '')?.[1];
    if (!ref) throw Error('The page does not show ' + String(line));
    progress.page = await progress.callTool(toolName, { ref, ...input });
  };

const report =
  (bug: Record<string, unknown>): Step =>
  ({ callTool, entryStep }) =>
    callTool('report_bug', { ...bug, from_step: entryStep });

const read: Step = ({ callTool }) => callTool('read_page');
const look = (...paths: string[]) => paths.flatMap((url) => [open(url), read]);

/** The first call may be answered with ideas for more tests. */
const finish: Step = ({ callTool }) => callTool('finish').catch(() => callTool('finish'));

const reportEarlyReturn: Step[] = [
  open('/'),
  say('The search offers a return date. I try one before the departure.'),
  use('type', /textbox "Depart"/, { value: '2027-02-10' }),
  use('type', /textbox "Return"/, { value: '2027-02-03' }),
  use('click', /button "Find sailings"/),
  report({
    title: 'A return date before the departure is accepted',
    severity: 'High',
    expected: 'The search asks for a return date on or after the departure.',
    actual: 'The sailings are shown with a return a week before the departure.',
    steps: ['Open the start page', 'Depart on 10 February 2027', 'Return on 3 February 2027', 'Find sailings'],
    note: 'Return is before the departure',
    checks: [
      { type: 'textVisible', text: '3 Feb 2027' },
      { type: 'urlMatches', pattern: '/sailings' },
    ],
  }),
];

const reportUnknownBooking: Step[] = [
  open('/manage'),
  say('I look up a booking that does not exist.'),
  use('type', /textbox "Booking/, { value: 'ZZ-00000' }),
  use('type', /textbox "Surname/, { value: 'Lindqvist' }),
  use('click', /button "Find/),
  report({
    title: 'An unknown booking reference shows a blank page',
    severity: 'Critical',
    expected: 'A message says that the booking was not found.',
    actual: 'Nothing is shown.',
    steps: ['Open Manage booking', 'Enter ZZ-00000 and Lindqvist', 'Find booking'],
    note: 'Nothing is shown',
    checks: [{ type: 'blankPage' }],
  }),
];

const reportHiddenButton: Step[] = [
  open('/sailings'),
  use('click', /button "Select 09:40"/),
  say('Continue seems to be under the bar with the fare.'),
  report({
    title: 'Continue is hidden behind the fare bar on a phone',
    severity: 'Medium',
    expected: 'Continue can be tapped.',
    actual: 'The fare bar lies over it.',
    steps: ['Open the sailings on a phone', 'Select 09:40'],
    note: 'Covered by the fare bar',
    checks: [{ type: 'elementCovered', target: { role: 'button', name: 'Continue' } }],
  }),
];

const lookUpBooking: Step[] = [
  open('/manage'),
  use('type', /textbox "Booking/, { value: 'SKR-1' }),
  say('The form keeps what I type.'),
];
