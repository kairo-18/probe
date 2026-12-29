import type {
  HarnessId,
  LaunchInput,
  ModelInfo,
  Project,
  SessionSummary,
  SessionTarget,
  SignInUser,
} from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import {
  type FormProblem,
  type FormValues,
  budgetApplies,
  formProblem,
  launchedText,
  maskedTextError,
  usersProblem,
} from '../lib/plan.ts';
import { isAndroidUrl, packageOf } from '../lib/android.ts';
import { defaultModel, findModel } from '../lib/models.ts';
import { data } from './data-store.ts';
import { selectSession, showView } from './navigation.ts';
import { createStore } from './store.ts';
import { showToast, ui } from './ui.ts';

export interface FormState extends FormValues {
  /** Offered only when the engine has Android testing. */
  platform: 'web' | 'android';
  /** null = follow the saved default until the user moves the slider. */
  testerCount: number | null;
  budgetUsd: number | null;
  maxMinutes: number;
  /** IDs of saved users that testers should not be. A new user takes part unless it is switched off. */
  unusedUserIds: string[];
  /** Millions. Used for models that are not billed per use; those stop at the budget instead. */
  maxMillionTokens: number;
  modelRef: string | null;
  harness: HarnessId | null;
  modelFilter: string;
  /** Why it cannot be launched. A new object for every attempt, so that the view can point at it again. */
  problem: FormProblem | null;
  isAdvancedOpen: boolean;
  launching: boolean;
}

/** Lives outside the view: the form keeps its values after launch. */
export const form = createStore<FormState>({
  platform: 'web',
  mode: 'project',
  projectId: '',
  url: 'http://localhost:3000',
  newName: '',
  newPath: '',
  newStartCommand: 'npm run dev',
  instructions: '',
  strategies: ['exploratory', 'edge-cases', 'responsive'],
  viewports: ['desktop', 'phone'],
  testerCount: null,
  budgetUsd: null,
  maxMinutes: 10,
  unusedUserIds: [],
  maxMillionTokens: 10,
  modelRef: null,
  harness: null,
  modelFilter: '',
  problem: null,
  isAdvancedOpen: false,
  launching: false,
});

export const editForm = (patch: Partial<FormState>): void => form.set({ problem: null, ...patch });

export const selectableProjects = (projects: readonly Project[]): Project[] =>
  projects.filter((project) => project.kind === 'project');
/** Without projects there is nothing to pick, so the first run starts with a URL. */
export const effectiveTargetMode = (formState: FormState, projects: readonly Project[]): FormState['mode'] =>
  formState.mode === 'project' && !selectableProjects(projects).length ? 'url' : formState.mode;
export const selectedProject = (formState: FormState, projects: readonly Project[]): Project | undefined => {
  const selectable = selectableProjects(projects);
  return selectable.find((project) => project.id === formState.projectId) ?? selectable[0];
};

/** The project that keeps the users of the target. Sessions on a bare address share a hidden one per site. */
export function signInProject(formState: FormState, projects: readonly Project[]): Project | undefined {
  const mode = effectiveTargetMode(formState, projects);
  if (mode === 'project') return selectedProject(formState, projects);
  if (mode === 'create') return undefined;
  const origin = originOf(formState.url);
  return projects.find(
    (project) => project.kind === 'url' && !isAndroidUrl(project.url) && origin && originOf(project.url) === origin,
  );
}

/** The saved users that testers will be. */
export const chosenUsers = (formState: FormState, projects: readonly Project[]): SignInUser[] =>
  (signInProject(formState, projects)?.signIns ?? []).filter((user) => !formState.unusedUserIds.includes(user.id));

const originOf = (url: string): string | null => URL.parse(url.trim())?.origin ?? null;

/** The model the user picked, or the default. */
export function selectedModel(formState: FormState): ModelInfo | null {
  const { harnesses, settings } = data.get();
  const picked = findModel(harnesses, formState.modelRef);
  return picked && picked.policy !== 'blocked' ? picked : defaultModel(harnesses, settings);
}

export function toSessionTarget(formState: FormState, projects: readonly Project[]): SessionTarget {
  const mode = effectiveTargetMode(formState, projects);
  if (mode === 'project') return { mode, projectId: selectedProject(formState, projects)?.id ?? '' };
  const url = formState.url.trim().replace(/\/$/, '');
  if (mode === 'url') return { mode, url };
  return {
    mode,
    name: formState.newName.trim(),
    path: formState.newPath.trim(),
    startCommand: formState.newStartCommand.trim(),
    url,
  };
}

export function toLaunchInput(formState: FormState): LaunchInput {
  const { projects, settings } = data.get();
  const model = selectedModel(formState);
  return {
    target: toSessionTarget(formState, projects),
    instructions: formState.instructions.trim(),
    strategies: formState.strategies,
    viewports: formState.viewports,
    modelRef: model?.ref ?? '',
    testers: formState.testerCount ?? settings.testers,
    budgetUsd: formState.budgetUsd ?? settings.budgetUsd,
    maxMinutes: formState.maxMinutes,
    signInAs: chosenUsers(formState, projects).map((user) => user.name),
    maxTokens: budgetApplies(model?.billing ?? null) ? null : Math.round(formState.maxMillionTokens * 1e6),
  };
}

/** Opens the form on a project. A bare address is not in the project list: its URL is filled in. */
export function startWebSession({ id, kind, url }: Project): void {
  editForm({ platform: 'web', ...(kind === 'project' ? { mode: 'project', projectId: id } : { mode: 'url', url }) });
  showView('new');
}

/** Picks the model of an earlier run, or says why it cannot be used. */
export function chooseModelOf(session: SessionSummary): boolean {
  const { harnesses, harnessState } = data.get();
  if (harnessState === 'loading') {
    showToast('Still checking models. Try again when detection finishes.');
    return false;
  }
  const model = findModel(harnesses, session.modelRef);
  if (model?.policy === 'blocked') {
    showToast('The original model is blocked by policy. This run cannot be repeated.');
    return false;
  }
  if (!model || !harnesses.some((harness) => harness.id === model.harness && harness.status === 'ready')) {
    showToast('Reconnect the original model in Settings before rerunning.');
    showView('settings', { settingsTab: 'agentClis' });
    return false;
  }
  editForm({ modelRef: model.ref, harness: model.harness, modelFilter: '' });
  return true;
}

export function prepareWebRetry(session: SessionSummary): void {
  if (!chooseModelOf(session)) return;
  const { projects } = data.get();
  editForm({
    platform: 'web',
    mode: selectableProjects(projects).some((project) => project.id === session.projectId) ? 'project' : 'url',
    projectId: session.projectId,
    url: session.targetUrl,
    instructions: session.instructions,
    unusedUserIds: [],
    strategies: session.strategies,
    viewports: session.viewports,
    testerCount: Math.max(1, Math.min(6, session.testers.length)),
    budgetUsd: Math.max(1, Math.min(25, session.budgetUsd)),
    maxMinutes: Math.max(5, Math.min(60, session.maxMinutes)),
    maxMillionTokens: Math.max(0.1, Math.min(100, (session.maxTokens ?? 10e6) / 1e6)),
  });
  const usersOfRun = new Set(session.testers.flatMap((tester) => tester.signInAs ?? []));
  form.set((formState) => ({
    unusedUserIds: chosenUsers(formState, projects)
      .filter((user) => !usersOfRun.has(user.name))
      .map((user) => user.id),
    problem: retryProblem(formState, usersOfRun),
  }));
  showView('new');
}

/** What the original run had, and Probe can no longer supply. */
function retryProblem(formState: FormState, usersOfRun: Set<string>): FormProblem | null {
  const savedUsers = chosenUsers(formState, data.get().projects).map((user) => user.name);
  const missing = [...usersOfRun].filter((name) => !savedUsers.includes(name));
  if (missing.length)
    return {
      field: 'signIn',
      message: `The original run was signed in as ${missing.join(', ')}, but that sign-in is gone. Sign in again, or launch without it.`,
    };
  const message = maskedTextError(formState.instructions);
  return message ? { message, field: 'instructions' } : null;
}

export async function launchSession(): Promise<void> {
  const formState = form.get();
  const model = selectedModel(formState);
  if (formState.launching || !model) return;
  const { projects } = data.get();
  const mode = effectiveTargetMode(formState, projects);
  const input = toLaunchInput(formState);
  const problem =
    formProblem({ ...formState, mode }, !!model, !!selectedProject(formState, projects)) ??
    usersProblem(input.signInAs?.length ?? 0, input.testers);
  if (problem) {
    const isInAdvanced = !!problem.field && ['strategies', 'viewports', 'testers'].includes(problem.field);
    form.set({ problem, ...(isInAdvanced ? { isAdvancedOpen: true } : {}) });
    return;
  }
  form.set({ problem: null, launching: true });
  try {
    const session = await client().call('session.launch', input);
    form.set({ launching: false });
    // The new project exists now: launching again must not create it twice.
    if (mode === 'create') form.set({ mode: 'project', projectId: session.projectId, newName: '', newPath: '' });
    showLaunchedSession(session);
  } catch (failure) {
    form.set({ launching: false, problem: { message: messageOf(failure), field: null } });
  }
}

/** The engine's push can arrive before the answer: the session is then in the list already. */
export function showLaunchedSession(session: SessionSummary): void {
  data.set(({ sessions }) =>
    sessions.some((known) => known.id === session.id)
      ? {}
      : { sessions: [{ ...session, ticks: session.ticks ?? [] }, ...sessions] },
  );
  ui.set((state) => ({ expandedProjects: { ...state.expandedProjects, [session.projectId]: true } }));
  selectSession(session.id, 'live', { showAllTesters: false, selectedFindingId: null, findingFilter: 'open' });
  const target = isAndroidUrl(session.targetUrl) ? packageOf(session.targetUrl) : session.targetUrl;
  showToast(launchedText(session.testers.length, target));
}
