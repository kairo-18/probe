import { z } from 'zod';
import type { Locator, ReplayAction, Verb } from '@probe/contract';
import { shownBugChecksSchema, shortText, stepNumber } from './bug-check-schema.ts';

// Changing a description here changes how testers behave: run the evaluation before and after (docs/EVALUATION.md).

/** Enough for a menu or a form, and little enough to stay well within the time a step may take. */
const MAX_KEY_REPEATS = 20;

const ref = z.string().regex(/^(?:f\d+)?e\d+$/);

/** A model fills the fields in this order: what it saw first, so that the title sums that up and not what it expected to see. */
const bugReportSchema = z.object({
  from_step: stepNumber,
  steps: z.array(shortText).min(1).max(50),
  actual: shortText.describe('Only what the page showed.'),
  expected: shortText.describe(
    'What the app itself says or promises, quoted, or what every visitor would expect. Never a rule you assume.',
  ),
  checks: shownBugChecksSchema,
  title: shortText.describe('The defect that actual and checks prove, nothing more.'),
  severity: z.enum(['Critical', 'High', 'Medium', 'Low']),
  note: shortText.optional(),
  distinct: z
    .boolean()
    .optional()
    .describe('Set true only after Probe showed you a similar report and yours is a different defect.'),
  viewport: z
    .object({
      w: z.number().int().min(240).max(2560),
      h: z.number().int().min(320).max(2160),
    })
    .optional()
    .describe('Only when reporting a defect observed at another viewport size, such as a CSS breakpoint edge.'),
});
export type BugReport = z.infer<typeof bugReportSchema>;

const journeySchema = z.object({ name: shortText, from_step: stepNumber, to_step: stepNumber });
const finishSchema = z.object({ journeys: z.array(journeySchema).optional() });
export type FinishReport = z.infer<typeof finishSchema>;

/** Tool input once its ref is resolved. Fields a tool does not take are undefined. */
export interface ActionInput {
  url: string;
  value: string;
  key: string;
  text: string;
  times?: number;
  until?: string;
  /** The element the ref points at. */
  target?: Locator;
}

export interface ToolDefinition {
  description: string;
  input: z.ZodObject;
  /** How the step reads in the timeline. Default: "observe". */
  verb?: Verb;
  /** Timeline text for calls that have no element, text or address to name. */
  label?: string;
  /** The browser action the call performs, for tools that act. It is recorded and can be replayed. */
  toAction?(input: ActionInput): ReplayAction;
  /** False for tools that already are a remark, or need none. */
  acceptsRemark?: false;
}

export const TOOLS: Record<string, ToolDefinition> = {
  open: {
    description: 'Start a replayable sequence. Load the target URL or a path on this site.',
    input: z.object({ url: shortText }),
    verb: 'open',
    toAction: ({ url }) => ({ do: 'goto', path: url }),
  },
  read_page: {
    description: 'Refresh page text, controls and refs.',
    input: z.object({}),
    label: 'Reading the page',
  },
  click: {
    description: 'Activate one control by its current ref, e.g. e5.',
    input: z.object({ ref }),
    verb: 'click',
    toAction: ({ target }) => ({ do: 'click', target: required(target) }),
  },
  double_click: {
    description: 'Double-click quickly, e.g. to test repeated actions.',
    input: z.object({ ref }),
    verb: 'double-click',
    toAction: ({ target }) => ({ do: 'dblclick', target: required(target) }),
  },
  type: {
    description: 'Replace a field value. Dates use YYYY-MM-DD.',
    input: z.object({ ref, value: z.string().max(2000) }),
    verb: 'type',
    toAction: ({ target, value }) => ({ do: 'fill', target: required(target), value }),
  },
  select_option: {
    description: 'Choose an option by label or value, in a native select or a custom dropdown.',
    input: z.object({ ref, value: shortText }),
    verb: 'select',
    toAction: ({ target, value }) => ({ do: 'select', target: required(target), value }),
  },
  press_key: {
    description:
      'Press Enter, Tab, etc., optionally on a control. To move with Tab or an arrow key, do not call again for each stop: set until to the full name of the control to stop at, or times. With both, times is the limit. The result lists where focus went.',
    input: z.object({
      ref: ref.optional(),
      key: shortText,
      times: z.int().min(1).max(MAX_KEY_REPEATS).optional(),
      until: shortText.optional(),
    }),
    verb: 'press',
    toAction: ({ target, key, times, until }) => {
      if (until) return { do: 'press', target, key, times: times ?? MAX_KEY_REPEATS, until };
      return { do: 'press', target, key, ...(times && times > 1 ? { times } : {}) };
    },
  },
  go_back: {
    description: 'Browser Back.',
    input: z.object({}),
    verb: 'go back',
    label: 'Browser Back',
    toAction: () => ({ do: 'back' }),
  },
  go_forward: {
    description: 'Browser Forward.',
    input: z.object({}),
    verb: 'go forward',
    label: 'Browser Forward',
    toAction: () => ({ do: 'forward' }),
  },
  reload: {
    description: 'Reload the page.',
    input: z.object({}),
    verb: 'reload',
    label: 'Page',
    toAction: () => ({ do: 'reload' }),
  },
  scroll_to: {
    description: 'Scroll to element.',
    input: z.object({ ref }),
    verb: 'scroll to',
    toAction: ({ target }) => ({ do: 'scrollTo', target: required(target) }),
  },
  wait_for: {
    description: 'Wait for visible text.',
    input: z.object({ text: shortText }),
    verb: 'wait for',
    toAction: ({ text }) => ({ do: 'waitFor', text }),
  },
  screenshot: {
    description: 'Save screenshot and read page.',
    input: z.object({}),
    label: 'Looking at the page',
  },
  check_layout: {
    description: 'Check horizontal overflow, broken visible images, and whether a control is covered after scrolling.',
    input: z.object({ ref: ref.optional() }),
    verb: 'check',
    label: 'Page layout',
  },
  note: {
    description: 'Record a short observation.',
    input: z.object({ text: shortText }),
    acceptsRemark: false,
  },
  coverage: {
    description: 'See unvisited links, known bugs and where other testers are.',
    input: z.object({}),
    label: 'Checking what is left to explore',
    acceptsRemark: false,
  },
  report_bug: {
    description:
      'Report immediately while bug is visible. from_step = number of an open. Checks must ALL hold now and would be FALSE if the app behaved correctly. Show the wrong value itself on the page that displays it, e.g. [{"type":"elementText","target":{"role":"status","name":"Items count"},"equals":"99"}]. Reaching the next page is not enough on its own. Use role and name, never refs, in checks.',
    input: bugReportSchema,
    acceptsRemark: false,
  },
  finish: {
    description:
      'End testing. List up to 3 completed journeys, each with a 2 to 4 word name such as "Look up an order", with inclusive step numbers.',
    input: finishSchema,
    label: 'Finished testing',
    acceptsRemark: false,
  },
};

export function verbForTool(toolName: string): Verb {
  return TOOLS[toolName]?.verb ?? 'observe';
}

function required(target: Locator | undefined) {
  if (!target) throw Error('Missing ref');
  return target;
}
