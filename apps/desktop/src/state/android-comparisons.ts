import type { Finding } from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import { apkError } from '../lib/android.ts';
import { updateFinding } from './findings.ts';
import { createStore } from './store.ts';

/** One bug replayed on another build. The result stays apart from the bug: it does not change what was recorded. */
export interface AndroidComparison {
  apk: string;
  /** One at a time: a comparison and the saved check need the same emulator, and saving would change a running check. */
  activity: 'comparing' | 'checking' | 'saving' | null;
  error: string;
  result: Finding | null;
  /** The build that the result is about. */
  comparedApk: string;
}

export const NO_COMPARISON: AndroidComparison = {
  apk: '',
  activity: null,
  error: '',
  result: null,
  comparedApk: '',
};

/** By finding. Lives outside the view: replays go on when the user looks at something else. */
export const androidComparisons = createStore<Record<string, AndroidComparison>>({});

const comparisonOf = (id: string): AndroidComparison => androidComparisons.get()[id] ?? NO_COMPARISON;
const change = (id: string, patch: Partial<AndroidComparison>): void =>
  androidComparisons.set({ [id]: { ...comparisonOf(id), ...patch } });

export const chooseBuildToCompare = (id: string, apk: string): void => change(id, { apk, error: '' });

export async function compareBuild(id: string): Promise<void> {
  await replayChosenBuild(id, 'comparing', async (apk) => {
    change(id, { result: null, comparedApk: apk });
    change(id, { result: await client().call('android.verify', { id, apk }) });
  });
}

/** The engine works out the verdict and keeps it with the bug, together with the digest of the build. */
export async function runSavedCheck(id: string): Promise<void> {
  await replayChosenBuild(id, 'checking', async (apk) =>
    updateFinding(await client().call('android.regression', { id, apk })),
  );
}

export const saveAndroidCheck = ({ id, android }: Finding): Promise<void> =>
  changeSavedCheck(id, android!.check.expected);
export const removeAndroidCheck = ({ id }: Finding): Promise<void> => changeSavedCheck(id, null);

const changeSavedCheck = (id: string, expectedText: string | null): Promise<void> =>
  runAlone(id, 'saving', async () => updateFinding(await client().call('regression.save', { id, expectedText })));

async function replayChosenBuild(
  id: string,
  activity: 'comparing' | 'checking',
  replay: (apk: string) => Promise<void>,
): Promise<void> {
  const { apk, activity: current } = comparisonOf(id);
  if (current) return;
  const error = apkError(apk);
  if (error) return change(id, { error });
  await runAlone(id, activity, () => replay(apk.trim()));
}

async function runAlone(
  id: string,
  activity: NonNullable<AndroidComparison['activity']>,
  work: () => Promise<void>,
): Promise<void> {
  if (comparisonOf(id).activity) return;
  change(id, { activity, error: '' });
  try {
    await work();
  } catch (failure) {
    change(id, { error: messageOf(failure) });
  } finally {
    change(id, { activity: null });
  }
}
