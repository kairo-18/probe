import type { SessionSummary } from '@probe/contract';
import { isAndroidSession } from './android.ts';
import type { SessionViewId } from './shortcuts.ts';

const ALL_VIEWS: readonly SessionViewId[] = ['live', 'replay', 'findings', 'map'];
/** The map is made of web pages. */
const ANDROID_VIEWS: readonly SessionViewId[] = ['live', 'replay', 'findings'];

export const sessionViewsOf = (session: SessionSummary | undefined): readonly SessionViewId[] =>
  session && isAndroidSession(session) ? ANDROID_VIEWS : ALL_VIEWS;
