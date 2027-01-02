import { isGeneratedAddress } from '../shared/made-up-account.ts';
import type { ProbeEvent, ReplayAction } from '@probe/contract';

/** What a tester has done so far. A step's number is its position in `events`. */
export class StepHistory {
  readonly events: ProbeEvent[] = [];
  /** What was done to the page, by step number: what a replay repeats. Holds values as typed, unmasked. */
  private readonly actions = new Map<number, ReplayAction>();

  /** What the page said when the last action was over, unmasked: messages can fade before the tester reports. */
  textAfterLastAction = '';
  /** The same for just before the last action that could change something: what was there already proves nothing. */
  textBeforeLastAction = '';

  get nextStepNumber() {
    return this.events.length;
  }

  get lastEvent() {
    return this.events.at(-1);
  }

  addAction(stepNumber: number, action: ReplayAction) {
    this.actions.set(stepNumber, action);
  }

  noteTextAfter(action: ReplayAction, text: string) {
    const canChangePage = action.do !== 'waitFor' && action.do !== 'scrollTo';
    if (canChangePage) this.textBeforeLastAction = action.do === 'goto' ? '' : this.textAfterLastAction;
    this.textAfterLastAction = text;
  }

  actionsSince(stepNumber: number) {
    return [...this.actions].filter(([number]) => number >= stepNumber).map(([, action]) => action);
  }

  /** Everything done since the first page was opened: it always works from a fresh browser. */
  allActions() {
    const actions = [...this.actions.values()];
    const firstOpen = actions.findIndex((action) => action.do === 'goto');
    return firstOpen < 0 ? [] : actions.slice(firstOpen);
  }

  /** True when the generated address was first typed at this step or later. */
  isFirstTypedSince(stepNumber: number, accountId: string) {
    const firstTyped = [...this.actions].find(
      ([, action]) => action.do === 'fill' && isGeneratedAddress(action.value, accountId),
    );
    return !!firstTyped && firstTyped[0] >= stepNumber;
  }

  /** True when the last action led here from another page. Opening an address does not count: that asks for the page. */
  hasLastActionLedTo(path: string) {
    const last = [...this.actions].at(-1);
    if (!last || last[1].do === 'goto') return false;
    const pathBefore = this.events[last[0] - 1]?.path;
    return pathBefore !== undefined && pathBefore !== path;
  }

  /** The last step up to this one that opened an address: where a bug reproduction can start. */
  findLastEntryStep(stepNumber = Infinity) {
    return [...this.actions].findLast(([number, action]) => number <= stepNumber && action.do === 'goto')?.[0];
  }

  /** Map nodes visited between two steps, without staying on the same one twice in a row. */
  nodesVisitedBetween(firstStep: number, lastStep: number) {
    return this.events
      .slice(firstStep, lastStep + 1)
      .map((event) => event.mapNodeId)
      .filter((nodeId, index, all): nodeId is string => !!nodeId && nodeId !== all[index - 1]);
  }
}
