import type { ProbeEvent, ReplayAction } from '@probe/contract';

/** What a tester has done so far. A step's number is its position in `events`. */
export class StepHistory {
  readonly events: ProbeEvent[] = [];
  /** What was done to the page, by step number: what a replay repeats. Holds values as typed, unmasked. */
  private readonly actions = new Map<number, ReplayAction>();

  /** What the page said when the last action was over, unmasked: messages can fade before the tester reports. */
  textAfterLastAction = '';

  get nextStepNumber() {
    return this.events.length;
  }

  get lastEvent() {
    return this.events.at(-1);
  }

  addAction(stepNumber: number, action: ReplayAction) {
    this.actions.set(stepNumber, action);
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

  isEntryStep(stepNumber: number) {
    return this.actions.get(stepNumber)?.do === 'goto';
  }

  /** The step that opened the current sequence: where a bug reproduction can start. */
  findLastEntryStep() {
    return [...this.actions].findLast(([, action]) => action.do === 'goto')?.[0];
  }

  /** Map nodes visited between two steps, without staying on the same one twice in a row. */
  nodesVisitedBetween(firstStep: number, lastStep: number) {
    return this.events
      .slice(firstStep, lastStep + 1)
      .map((event) => event.mapNodeId)
      .filter((nodeId, index, all): nodeId is string => !!nodeId && nodeId !== all[index - 1]);
  }
}
