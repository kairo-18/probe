import type { BugCheck, ReplayAction } from '../../packages/contract/src/index.ts';

/** Proves that a seeded bug can be shown and told apart, without a model. Not used in live runs. */
export interface ReferenceReplay {
  actions: ReplayAction[];
  checks: BugCheck[];
}

const OPEN: ReplayAction = { do: 'goto', path: '/' };
const click = (role: string, name: string, nth?: number): ReplayAction => ({
  do: 'click',
  target: { role, name, ...(nth === undefined ? {} : { nth }) },
});
const shows = (role: string, name: string): BugCheck => ({
  type: 'elementState',
  target: { role, name },
  state: 'visible',
});
const SESSION = 'Book a crossing and look up a booking';

export const REFERENCE_REPLAYS: Record<string, ReferenceReplay> = {
  P1: {
    actions: [OPEN, click('button', 'Accept')],
    checks: [shows('button', 'Accepted 1'), shows('button', 'Dismissed 1')],
  },
  P2: {
    actions: [OPEN, click('button', 'Export all'), click('button', 'Playwright stub')],
    checks: [{ type: 'elementText', target: { css: 'textarea' }, includes: '"severity": "Critical"' }],
  },
  P3: {
    // Testers come before the replays that have a 5 too.
    actions: [
      OPEN,
      click('button', 'Settings ,'),
      click('tab', 'Testing defaults'),
      click('button', '5', 0),
      click('button', 'New session N'),
    ],
    checks: [{ type: 'textVisible', text: 'Launch 3 testers' }],
  },
  P4: {
    actions: [OPEN, click('button', 'New session N'), click('button', 'Test sign-up')],
    checks: [
      {
        type: 'elementText',
        target: { role: 'textbox', name: 'Testing instructions' },
        includes: 'Explore the whole app',
      },
    ],
  },
  P5: {
    actions: [OPEN, click('button', 'Search or run ⌘K'), click('option', 'Help: keyboard shortcuts')],
    checks: [shows('heading', 'Storage and recording')],
  },
  P6: {
    actions: [
      OPEN,
      click('button', 'Actions for ' + SESSION),
      click('menuitem', 'Rename…'),
      { do: 'fill', target: { role: 'textbox', name: 'Session name' }, value: 'Ferry bookings in spring' },
      click('button', 'Rename'),
    ],
    checks: [{ type: 'elementText', target: { role: 'heading', name: 'Ferry book' }, equals: 'Ferry book' }],
  },
  P7: {
    actions: [OPEN, click('tab', 'Replay'), click('tab', 'Network')],
    checks: [{ type: 'blankPage' }],
  },
  P8: {
    actions: [OPEN, click('button', 'Dismiss'), click('button', 'Undo')],
    checks: [shows('button', 'Accepted 1')],
  },
};
