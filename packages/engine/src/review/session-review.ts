import type { ExplorationMap, ProbeEvent, ReviewNote, SessionSummary, Tester } from '@probe/contract';
import { routeKey } from '../exploration/page-identity.ts';

const MAX_NOTES_PER_KIND = 4;
/** Shorter waits do not change what a session finds. */
const LONG_THROTTLING_MS = 15_000;

const LIMIT_NAMES: Record<string, string> = {
  'time-limit': 'the time limit',
  'token-limit': 'the token limit',
  budget: 'the budget',
  'usage-limit': "the plan's usage limit",
};

/** The recording of a session, prepared for the rules below. */
interface Recording {
  testers: Tester[];
  /** Every step except notes. */
  steps: ProbeEvent[];
  actions: ProbeEvent[];
  reports: ProbeEvent[];
  map: ExplorationMap;
}

/** What got in the testers' way, from the recorded steps alone: no model, so it is there however a run ends. */
export function reviewSession(session: SessionSummary, events: ProbeEvent[], map: ExplorationMap): ReviewNote[] {
  const steps = events.filter((event) => event.tool.name !== 'note');
  const recording: Recording = {
    testers: session.testers,
    steps,
    actions: steps.filter((step) => step.kind === 'act'),
    reports: steps.filter((step) => step.tool.name === 'report_bug'),
    map,
  };

  const cutShort = [...noteTestersCutShort(recording), ...noteThrottling(recording)];
  const notes = [
    ...noteRefusedReports(recording),
    ...cutShort,
    ...noteUnusableControls(recording),
    ...noteHeavyTabbing(recording),
    ...noteNarrowExploration(recording),
    ...noteUnopenedPages(recording),
  ];
  return addMissingReportsNote(notes, recording, cutShort.length);
}

/** Reports that were refused and never came through in another form. */
function noteRefusedReports({ testers, reports }: Recording): ReviewNote[] {
  const accepted = reports.filter((report) => report.ok);
  const isAboutKnownBug = (report: ProbeEvent) => /^(Already known|Similar to)/.test(report.detail);
  const refused: ProbeEvent[] = [];
  for (const report of reports) {
    if (report.ok || isAboutKnownBug(report)) continue;
    const title = reportedTitle(report);
    const cameThrough = [...accepted, ...refused].some((other) => areTitlesAlike(reportedTitle(other), title));
    if (title && !cameThrough) refused.push(report);
  }
  return refused.slice(0, MAX_NOTES_PER_KIND).map((report) => ({
    kind: 'refused',
    at: positionOf(report),
    text: `${testerName(testers, report.testerId)} tried to report ${quote(reportedTitle(report), 140)}, but Probe could not confirm it on the page and did not accept it. Check it yourself.`,
  }));
}

function noteTestersCutShort({ testers }: Recording): ReviewNote[] {
  const limitOf = (tester: Tester) => {
    if (tester.status === 'stopped' && tester.statusReason && LIMIT_NAMES[tester.statusReason])
      return LIMIT_NAMES[tester.statusReason];
    if (tester.status === 'failed' && tester.statusReason?.startsWith('Usage limit reached.'))
      return LIMIT_NAMES['usage-limit'];
    return undefined;
  };
  const cutShort = testers.flatMap((tester) => {
    const limit = limitOf(tester);
    return limit ? [{ tester, limit }] : [];
  });
  if (!cutShort.length) return [];
  const isEveryone = cutShort.length === testers.length && cutShort.length > 1;
  const names = joinNames(cutShort.map(({ tester }) => tester.name));
  const subject = isEveryone ? 'All testers were' : names + (cutShort.length > 1 ? ' were' : ' was');
  const uniqueLimits = [...new Set(cutShort.map(({ limit }) => limit))];
  return [{ kind: 'cut-short', at: null, text: `${subject} stopped by ${joinNames(uniqueLimits)} before finishing.` }];
}

/** A tester that waits looks idle, and a run with fewer steps finds less. */
function noteThrottling({ testers }: Recording): ReviewNote[] {
  const longest = Math.max(...testers.map((tester) => tester.throttledMs ?? 0));
  if (longest < LONG_THROTTLING_MS) return [];
  const seconds = Math.round(longest / 1000);
  const text = `The model provider limited requests, so a tester waited up to ${seconds} s in total. Fewer testers, or one session at a time, get further.`;
  return [{ kind: 'cut-short', at: null, text }];
}

/** Controls that testers tried more than once without success, the most tried first. */
function noteUnusableControls({ testers, actions }: Recording): ReviewNote[] {
  // "Tab × 20": the keys were pressed, only the control named in until was not reached.
  const failed = actions.filter((action) => !action.ok && !/Stale ref|Repeated action| × \d+$/.test(action.detail));
  const attemptsPerControl = Map.groupBy(failed, (action) => routeKey(action.path) + ' ' + action.target);
  return [...attemptsPerControl.values()]
    .filter((attempts) => attempts.length > 1)
    .sort((a, b) => b.length - a.length)
    .slice(0, MAX_NOTES_PER_KIND)
    .map((attempts) => {
      const first = attempts[0]!;
      const names = joinNames([...new Set(attempts.map((attempt) => testerName(testers, attempt.testerId)))]);
      const lastResult = attempts.at(-1)!.detail.split('\n')[0]!.slice(0, 90);
      return {
        kind: 'blocked',
        at: positionOf(first),
        text: `${names} could not use ${quote(first.target, 60)} on ${routeKey(first.path)} (${attempts.length} tries). Last result: ${lastResult}.`,
      };
    });
}

function noteHeavyTabbing({ actions }: Recording): ReviewNote[] {
  const tabSteps = actions.filter(isTabStep);
  const tabPresses = countPresses(tabSteps);
  const allPresses = countPresses(actions);
  if (tabPresses < 20 || tabPresses < 0.15 * allPresses) return [];
  return [
    {
      kind: 'keyboard',
      at: positionOf(tabSteps[0]!),
      text: `${percentage(tabPresses, allPresses)}% of actions (${tabPresses}) only pressed Tab. Testers had trouble reaching something by clicking, so parts of the page may be barely tested.`,
    },
  ];
}

/** The detail of a key step is the key, and how often it was pressed: "Tab × 6". */
function isTabStep({ tool, detail }: ProbeEvent) {
  return tool.name === 'press_key' && /^(Shift\+)?Tab( × \d+)?$/.test(detail);
}

/** One step can press a key several times: it counts as that many actions. */
function countPresses(actions: ProbeEvent[]) {
  const pressesOf = ({ tool, detail }: ProbeEvent) =>
    tool.name === 'press_key' ? Number(/ × (\d+)$/.exec(detail)?.[1] ?? 1) : 1;
  return actions.reduce((total, action) => total + pressesOf(action), 0);
}

function noteNarrowExploration({ steps, map }: Recording): ReviewNote[] {
  const stepsPerRoute = Map.groupBy(steps, (step) => routeKey(step.path));
  const busiest = [...stepsPerRoute].sort(([, a], [, b]) => b.length - a.length)[0];
  if (!busiest || steps.length < 30 || knownPages(map).length <= 1) return [];
  const [route, stepsThere] = busiest;
  if (!route || stepsThere.length < 0.7 * steps.length) return [];
  const share = percentage(stepsThere.length, steps.length);
  return [{ kind: 'narrow', at: null, text: `${share}% of steps were on one page, ${route}.` }];
}

function noteUnopenedPages({ map }: Recording): ReviewNote[] {
  const unopened = knownPages(map)
    .filter((page) => page.status === 'unexplored' && !page.path.startsWith('/cdn-cgi/'))
    .map((page) => page.path);
  if (!unopened.length) return [];
  const subject = unopened.length === 1 ? '1 known page was' : unopened.length + ' known pages were';
  const examples = unopened.slice(0, 5).join(', ') + (unopened.length > 5 ? ' and more' : '');
  return [{ kind: 'unopened', at: null, text: `${subject} never opened: ${examples}.` }];
}

/** On its own this is what a sound app looks like; next to other gaps it matters. */
function addMissingReportsNote(notes: ReviewNote[], { steps, reports }: Recording, cutShortCount: number) {
  if (!notes.length || steps.length < 10 || reports.length) return notes;
  const note: ReviewNote = {
    kind: 'no-reports',
    at: null,
    text: 'No tester tried to report a bug. With the gaps listed here, that does not mean the app has none.',
  };
  const insertAt = notes.findIndex((entry) => entry.kind !== 'cut-short');
  const index = cutShortCount > 0 ? (insertAt < 0 ? notes.length : insertAt) : 0;
  return notes.toSpliced(index, 0, note);
}

function knownPages(map: ExplorationMap) {
  return map.nodes.filter((node) => node.kind === 'page');
}

function reportedTitle(report: ProbeEvent) {
  const title = (report.tool.input as { title?: unknown } | null)?.title;
  return typeof title === 'string' ? title : '';
}

function areTitlesAlike(a: string, b: string) {
  const wordsOf = (title: string) => new Set<string>(title.toLowerCase().match(/[\p{L}\d]{3,}/gu));
  const wordsA = wordsOf(a);
  const wordsB = wordsOf(b);
  if (!wordsA.size || !wordsB.size) return false;
  return wordsA.intersection(wordsB).size >= 0.5 * Math.min(wordsA.size, wordsB.size);
}

function positionOf({ testerId, k, t }: ProbeEvent) {
  return { testerId, k, t };
}

function testerName(testers: Tester[], id: string) {
  return testers.find((tester) => tester.id === id)?.name ?? 'A tester';
}

function percentage(part: number, whole: number) {
  return Math.round((100 * part) / Math.max(1, whole));
}

function quote(text: string, maxLength: number) {
  return '"' + text.replace(/\s+/g, ' ').trim().slice(0, maxLength) + '"';
}

/** "Wren, Otis and Juno" */
function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? '';
  return names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
}
