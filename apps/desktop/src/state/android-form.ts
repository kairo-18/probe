import type { AndroidAction, AndroidJourney, AndroidLaunchInput, SessionSummary } from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import {
  type AndroidFormValues,
  androidFormProblem,
  followsWrittenSteps,
  type JourneyStep,
  toAndroidLaunchInput,
} from '../lib/android.ts';
import { data } from './data-store.ts';
import { chooseModelOf, editForm, form, selectedModel, showLaunchedSession } from './form.ts';
import { showView } from './navigation.ts';
import { createStore } from './store.ts';
import { showToast } from './ui.ts';

let lastStepId = 0;
export const newStep = (action: AndroidAction): JourneyStep => ({ id: ++lastStepId, action });
const blankJourney = () => ({
  steps: [newStep({ kind: 'tap', target: '' })],
  checkTarget: '',
  expectedText: '',
});

/** The fields that only Android has. The model, and what is wrong with the form, are in `form`. */
export const androidForm = createStore<AndroidFormValues>({
  apk: '',
  localPorts: '',
  approach: 'journey',
  instructions: '',
  maxMinutes: 10,
  ...blankJourney(),
});

export function editAndroidForm(patch: Partial<AndroidFormValues>): void {
  androidForm.set(patch);
  editForm({});
}

/** Keep the APK path only until Probe closes. */
const launchedInputs = new Map<string, AndroidLaunchInput>();

export async function launchAndroidSession(): Promise<void> {
  if (form.get().launching) return;
  const values = androidForm.get();
  const model = selectedModel(form.get());
  const problem = androidFormProblem(values, model);
  if (problem) {
    form.set({ problem });
    return;
  }
  const input = toAndroidLaunchInput(values, model);
  form.set({ problem: null, launching: true });
  try {
    const session = await client().call('android.launch', input);
    launchedInputs.set(session.id, input);
    showLaunchedSession(session);
  } catch (failure) {
    form.set({ problem: { message: messageOf(failure), field: null } });
  } finally {
    form.set({ launching: false });
  }
}

const isAndroidOn = (): boolean => {
  const { androidEnabled } = data.get();
  if (!androidEnabled) showToast('Android testing is switched off in this copy of Probe.');
  return androidEnabled;
};

export function startAndroidSession(): void {
  if (!isAndroidOn()) return;
  editForm({ platform: 'android' });
  showView('new');
}

export function prepareAndroidRetry(session: SessionSummary): void {
  if (!isAndroidOn()) return;
  const isJourney = followsWrittenSteps(session);
  if (!isJourney && !chooseModelOf(session)) return;
  const known = launchedInputs.get(session.id);
  const journey = isJourney ? (session.androidJourney ?? known?.journey ?? recordedJourney(session.id)) : undefined;
  androidForm.set({
    apk: known?.apk ?? '',
    localPorts: (session.androidLocalPorts ?? []).join(', '),
    approach: isJourney ? 'journey' : 'explore',
    instructions: isJourney ? '' : session.instructions,
    maxMinutes: Math.max(5, Math.min(60, session.maxMinutes)),
    ...(journey ? toJourneyFields(journey) : blankJourney()),
  });
  editForm({
    platform: 'android',
    ...(known ? {} : { problem: { field: 'apk', message: missingText(isJourney && !journey) } }),
  });
  showView('new');
}

/** A bug keeps the steps that led to it. */
const recordedJourney = (sessionId: string): AndroidJourney | undefined =>
  data.get().details[sessionId]?.findings.find((finding) => finding.android)?.android;

const toJourneyFields = ({ actions, check }: AndroidJourney) => ({
  steps: actions.map(newStep),
  checkTarget: check.target,
  expectedText: check.expected,
});

const missingText = (areStepsMissing: boolean): string =>
  areStepsMissing
    ? 'Choose the APK and enter the steps again. The recording keeps neither.'
    : 'Choose the APK again. Probe does not keep its path.';
