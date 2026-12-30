import type { AndroidBuild, AndroidLaunchInput, ModelInfo, SessionSummary, SignInUser } from '@probe/contract';
import { findOrCreateAndroidProject } from './android-project.ts';
import { emptyMap } from '../exploration/exploration-map.ts';
import { createSession } from '../sessions/new-session.ts';
import type { Store } from '../storage/store.ts';
import { cleanText } from './inputs.ts';

const scripted: ModelInfo = {
  ref: 'android:journey',
  modelId: 'journey',
  providerId: 'local',
  label: 'Android check',
  billing: 'local',
  billingLabel: 'On device',
  policy: 'ok',
  policyNote: null,
  vision: false,
  harness: 'pi',
};

export function createAndroidSession(
  store: Store,
  build: AndroidBuild,
  request: AndroidLaunchInput,
  model = scripted,
  user?: SignInUser,
): SessionSummary {
  const project = findOrCreateAndroidProject(store, build);
  const targetUrl = project.url;
  const session = createSession({
    input: {
      target: { mode: 'project', projectId: project.id },
      modelRef: model.ref,
      testers: 1,
      strategies: ['functional'],
      viewports: ['phone'],
      maxTokens: request.modelRef ? 10_000_000 : null,
      budgetUsd: 1,
      maxMinutes: request.maxMinutes,
      instructions: cleanText(request.instructions),
    },
    targetUrl,
    project,
    model,
    testerPlans: [
      {
        name: 'Wren',
        role: 'Android tester',
        strategy: 'functional',
        viewport: 'phone',
        w: 1080,
        h: 2400,
        ...(user ? { signInAs: user.name } : {}),
      },
    ],
    createdAt: Date.now(),
    usedNames: store.listProjectSessions(project.id).map((item) => item.name),
  });
  session.android = build;
  if (request.localPorts?.length) session.androidLocalPorts = request.localPorts;
  if (request.hasInternet) session.androidHasInternet = true;
  if (user?.android) session.androidUser = user.android;
  if (request.resetCommand) session.androidResetCommand = request.resetCommand;
  if (request.journey) session.androidJourney = request.journey;
  store.createSessionStorage(session.id, store.settings.recordingsDir, emptyMap());
  return session;
}
