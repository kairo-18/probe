// The events of one attempt, by kind and time. A missing event has no time: every comparison with one is false, so
// each check asks for what has to be true.
import type { HarnessEvent } from './harness-evidence.ts';

type EventKind = HarnessEvent['kind'];

export class EventLog {
  #events: HarnessEvent[];

  constructor(events: HarnessEvent[]) {
    this.#events = events;
  }

  all(...kinds: EventKind[]) {
    return this.#events.filter((event) => kinds.includes(event.kind));
  }

  count(kind: EventKind) {
    return this.all(kind).length;
  }

  time(kind: EventKind) {
    return this.all(kind)[0]?.atMs ?? Number.NaN;
  }

  /** Long before everything when there is none, so that it can be left out of a maximum. */
  last(kind: EventKind) {
    return this.all(kind).at(-1)?.atMs ?? -Infinity;
  }

  /** On the job route this is the last wait: the harness learns only there how the restart ended. */
  toldAt() {
    return Math.max(this.time('restart-answered'), this.last('wait-answered'));
  }

  /** The restart is over, one way or the other. */
  endedAt() {
    const ends = this.all('device-ready', 'deadline-reached', 'restart-cancelled');
    return ends[0]?.atMs ?? Number.NaN;
  }

  /** The call that was waiting for an answer just before this event. */
  openCallAt(moment: EventKind) {
    const end = this.#events.findIndex(({ kind }) => kind === moment);
    const before = this.#events.slice(0, Math.max(end, 0));
    const call = before.findLast(({ kind }) => kind === 'restart-called' || kind === 'wait-called');
    const isOver = before.some(({ kind, callId }) => CALL_ENDS.includes(kind) && callId === call?.callId);
    return isOver ? undefined : call;
  }
}

const CALL_ENDS: EventKind[] = ['restart-answered', 'wait-answered', 'harness-timeout'];
