import type { Project, SessionSummary } from '@probe/contract';
import { isAndroidSession, isAndroidUrl } from '../lib/android.ts';
import { launchAndroidSession, prepareAndroidRetry, startAndroidSession } from './android-form.ts';
import { data } from './data-store.ts';
import { form, launchSession, prepareWebRetry, startWebSession } from './form.ts';

/** The form shown for Android only exists while the engine offers it. */
export const isAndroidForm = (): boolean => data.get().androidEnabled && form.get().platform === 'android';

export const launchFromForm = (): Promise<void> => (isAndroidForm() ? launchAndroidSession() : launchSession());

/** Opens the form on a project. */
export const startSessionFor = (project: Project): void =>
  isAndroidUrl(project.url) ? startAndroidSession() : startWebSession(project);

/** Fills in the form with what a session was started with. */
export const prepareRetry = (session: SessionSummary): void =>
  isAndroidSession(session) ? prepareAndroidRetry(session) : prepareWebRetry(session);
