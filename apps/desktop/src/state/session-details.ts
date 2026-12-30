import type { ServerMessage } from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import { applyToDetail, toSessionData } from './data.ts';
import { data } from './data-store.ts';

/** Messages that arrive while a session is being fetched, by session ID. */
const messagesDuringLoad = new Map<string, ServerMessage[]>();
/** Active detail fetches so concurrent callers await the same load instead of resolving early. */
const loadingPromises = new Map<string, Promise<void>>();
/** Links and notifications name only the bug: this finds its session. */
const sessionOfFinding = new Map<string, string>();

export const rememberFinding = (findingId: string, sessionId: string): void => {
  sessionOfFinding.set(findingId, sessionId);
};

export const knownSessionOf = (findingId: string): string | undefined => sessionOfFinding.get(findingId);

/** Keeps a pushed message for a session whose answer is still on its way. */
export function keepForLoadingSession(message: ServerMessage): void {
  if ('sessionId' in message) messagesDuringLoad.get(message.sessionId)?.push(message);
}

/** Fetches a session's recording, once unless `reload` is set. */
export function loadSessionDetail(sessionId: string, reload = false): Promise<void> {
  const existing = loadingPromises.get(sessionId);
  if (existing) return existing;
  if (data.get().details[sessionId] && !reload) return Promise.resolve();

  const arrivedMeanwhile: ServerMessage[] = [];
  messagesDuringLoad.set(sessionId, arrivedMeanwhile);
  data.set((state) => {
    const { [sessionId]: _previousError, ...detailError } = state.detailError;
    return { detailError };
  });
  const pending = (async () => {
    try {
      const answer = await client().call('session.get', { id: sessionId });
      // Pushes that arrived while the answer was on its way are newer or equal: apply them on top.
      const detail = arrivedMeanwhile.reduce(applyToDetail, toSessionData(answer));
      for (const finding of detail.findings) rememberFinding(finding.id, sessionId);
      data.set((state) => ({ details: { ...state.details, [sessionId]: detail } }));
    } catch (error) {
      data.set((state) => ({ detailError: { ...state.detailError, [sessionId]: messageOf(error) } }));
    } finally {
      messagesDuringLoad.delete(sessionId);
      loadingPromises.delete(sessionId);
    }
  })();
  loadingPromises.set(sessionId, pending);
  return pending;
}
