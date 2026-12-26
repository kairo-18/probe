import { type Extra, FINDINGS, type PageId, type PageState, type ScriptId, SCRIPTS } from './data.ts';
import type { MockPage } from './page-layout.ts';

/** Seconds between two passes of a script. */
const PAUSE_BETWEEN_PASSES = 6;

/** One step of a script, with the page as it is after the step. */
export interface ScriptStep {
  k: number;
  /** Seconds since the tester started. */
  seconds: number;
  verb: string;
  target: string;
  detail: string;
  page: PageId;
  v: PageState;
  /** Name of the element the step is about. */
  element: string;
  request?: Extra['net'];
  consoleEntry?: Extra['con'];
  /** Label of the bug found at this step. */
  findingLabel?: string;
}
export type Scripts = Record<ScriptId, ScriptStep[]>;

/** The scripts as steps, several passes long, with the page state carried forward. */
export const buildScripts = (passes: number): Scripts => ({
  explore: buildScript('explore', passes),
  edge: buildScript('edge', passes),
  responsive: buildScript('responsive', passes),
});

function buildScript(id: ScriptId, passes: number): ScriptStep[] {
  const source = SCRIPTS[id];
  const passSeconds = source.at(-1)![0] + PAUSE_BETWEEN_PASSES;
  const steps: ScriptStep[] = [];
  for (let pass = 0; pass < passes; pass++) {
    let pageState: PageState = {};
    for (const [seconds, verb, target, detail, page, stateChange, element, extra] of source) {
      pageState = { ...pageState, ...stateChange };
      steps.push({
        k: steps.length,
        seconds: seconds + pass * passSeconds,
        verb,
        target,
        detail,
        page,
        v: pageState,
        element,
        request: extra?.net,
        consoleEntry: extra?.con,
        findingLabel: pass === 0 ? extra?.f : undefined,
      });
    }
  }
  return steps;
}

const SIZES = [
  { w: 1280, h: 800 },
  { w: 768, h: 1024 },
  { w: 390, h: 844 },
];
/** Every page a tester can see, in every size. */
export function listScriptedPages(scripts: Scripts): MockPage[] {
  const pagesOfSteps = Object.values(scripts).flat();
  return [...pagesOfSteps, ...Object.values(FINDINGS)].flatMap(({ page, v }) =>
    SIZES.map((size) => ({ page, v, ...size })),
  );
}
