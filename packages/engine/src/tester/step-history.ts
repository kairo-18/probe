import type { ProbeEvent, ReplayAction } from '@probe/contract';

/** What a tester has done so far. A step's number is its position in `events`. */
export class StepHistory {
  readonly events: ProbeEvent[] = [];
  /** What was done to the page, by step number: what a replay repeats. Holds values as typed, unmasked. */
  private readonly actions = new Map<number, ReplayAction>();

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

  /** True when the text was first typed at this step or later. */
  isFirstTypedSince(stepNumber: number, text: string) {
    const firstTyped = [...this.actions].find(([, action]) => action.do === 'fill' && action.value.includes(text));
    return !!firstTyped && firstTyped[0] >= stepNumber;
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
