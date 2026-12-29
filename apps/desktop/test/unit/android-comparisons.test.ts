import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Finding } from '@probe/contract';
import { type ProbeClient, setClient } from '../../src/api/client.ts';

// The state modules read the address of the page while they load.
Object.assign(globalThis, { window: globalThis, location: new URL('http://localhost/?fresh') });
const state = await import('../../src/state/android-comparisons.ts');

const finding = {
  id: 'f1',
  sessionId: 's1',
  android: { actions: [], check: { target: 'id/count', expected: '1' } },
} as unknown as Finding;
const current = () => state.androidComparisons.get().f1!;

let calls: { method: string; params: unknown; answer: PromiseWithResolvers<unknown> }[] = [];
beforeEach(() => {
  calls = [];
  state.androidComparisons.set({ f1: state.NO_COMPARISON });
  const call = (method: string, params: unknown) => {
    const answer = Promise.withResolvers<unknown>();
    calls.push({ method, params, answer });
    return answer.promise;
  };
  setClient({ call } as unknown as ProbeClient);
});

test('a saved check runs on the chosen build, and nothing else starts meanwhile', async () => {
  state.chooseBuildToCompare('f1', ' /builds/fixed.apk ');
  const running = state.runSavedCheck('f1');
  assert.equal(current().activity, 'checking');
  await Promise.all([
    state.runSavedCheck('f1'),
    state.compareBuild('f1'),
    state.saveAndroidCheck(finding),
    state.removeAndroidCheck(finding),
  ]);
  assert.deepEqual(
    calls.map(({ method, params }) => ({ method, params })),
    [{ method: 'android.regression', params: { id: 'f1', apk: '/builds/fixed.apk' } }],
  );
  calls[0]!.answer.resolve(finding);
  await running;
  assert.equal(current().activity, null);
  assert.equal(current().result, null, 'the saved result belongs to the bug, not to the comparison');
});

test('a check needs a build, and a refused one says why', async () => {
  await state.runSavedCheck('f1');
  assert.match(current().error, /Choose the APK/);
  assert.equal(calls.length, 0);
  state.chooseBuildToCompare('f1', '/builds/other.apk');
  const running = state.runSavedCheck('f1');
  calls[0]!.answer.reject(Error('Choose the same Android package.'));
  await running;
  assert.equal(current().error, 'Choose the same Android package.');
  assert.equal(current().activity, null);
});

test('saving keeps the text that the bug expects, and needs no build', async () => {
  const saving = state.saveAndroidCheck(finding);
  calls[0]!.answer.resolve(finding);
  await saving;
  const removing = state.removeAndroidCheck(finding);
  calls[1]!.answer.resolve(finding);
  await removing;
  assert.deepEqual(
    calls.map(({ params }) => params),
    [
      { id: 'f1', expectedText: '1' },
      { id: 'f1', expectedText: null },
    ],
  );
});
