import type { Finding } from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import { data } from './data-store.ts';
import { updateFinding } from './findings.ts';
import { createStore } from './store.ts';

/** Regression checks being replayed one after the other, or the last time that happened. */
export interface CheckRun {
  ids: string[];
  /** When each finished check was replayed. */
  completed: Record<string, number>;
  /** Null when nothing is being replayed. */
  currentId: string | null;
  isStopping: boolean;
  error: string;
}

/** By project. Lives outside the view: a run goes on when the user looks at something else. */
export const checkRuns = createStore<Record<string, CheckRun>>({});

const changeRun = (projectId: string, patch: Partial<CheckRun>): void =>
  checkRuns.set((runs) => ({ [projectId]: { ...runs[projectId]!, ...patch } }));

export async function runChecks(projectId: string, checks: readonly Finding[]): Promise<void> {
  if (checkRuns.get()[projectId]?.currentId) return;
  const ids = checks.map((check) => check.id);
  checkRuns.set({ [projectId]: { ids, completed: {}, currentId: null, isStopping: false, error: '' } });
  for (const id of ids) {
    if (checkRuns.get()[projectId]!.isStopping) break;
    changeRun(projectId, { currentId: id });
    try {
      await runCheck(projectId, id);
    } catch (error) {
      changeRun(projectId, { error: messageOf(error) || 'Replay failed.' });
      break;
    }
  }
  changeRun(projectId, { currentId: null });
}

async function runCheck(projectId: string, id: string): Promise<void> {
  const result = await client().call('regression.run', { id });
  const verdict = result.regression?.lastRun;
  if (!verdict) throw Error('Replay returned no result.');
  updateFinding(result);
  replaceCheck(projectId, result);
  checkRuns.set((runs) => {
    const run = runs[projectId]!;
    return { [projectId]: { ...run, completed: { ...run.completed, [id]: verdict.at } } };
  });
}

/** Shown at once. The engine's push then refreshes the whole overview. */
function replaceCheck(projectId: string, result: Finding): void {
  data.set(({ overviews }) => {
    const overview = overviews[projectId];
    if (!overview) return {};
    const checks = overview.checks.map((check) => (check.id === result.id ? result : check));
    return { overviews: { ...overviews, [projectId]: { ...overview, checks } } };
  });
}

/** The replay in progress still finishes. */
export const stopChecks = (projectId: string): void => changeRun(projectId, { isStopping: true });
