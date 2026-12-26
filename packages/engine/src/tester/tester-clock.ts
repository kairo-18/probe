import type { Tester, TesterStatus } from '@probe/contract';

/** Active milliseconds since the tester started, without pauses. */
export function elapsedMs(tester: Tester) {
  const sinceLastSample = tester.status === 'running' ? Date.now() - tester.clockAt : 0;
  return tester.clockMs + sinceLastSample;
}

/** Changes the status and samples the clock, which only advances while the tester runs. */
export function setTesterStatus(tester: Tester, status: TesterStatus, currentActivity: string) {
  tester.clockMs = elapsedMs(tester);
  tester.clockAt = Date.now();
  tester.status = status;
  tester.now = currentActivity;
}
