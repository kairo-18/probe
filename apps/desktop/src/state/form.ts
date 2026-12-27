import {
  MAX_TESTERS,
  type CustomTesterInput,
  type HarnessId,
  type LaunchInput,
  type ModelInfo,
  type Project,
  type SessionSummary,
  type SessionTarget,
  type SignInUser,
  type Strategy,
  type ViewportName,
} from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import {
  DEFAULT_ROLES,
  type FormProblem,
  type FormValues,
  budgetApplies,
  defaultTesterName,
  formProblem,
  launchedText,
  maskedTextError,
  planTesters,
  usersProblem,
} from '../lib/plan.ts';
import { defaultModel, findModel } from '../lib/models.ts';
import { data } from './data-store.ts';
import { selectSession, showView } from './navigation.ts';
import { createStore } from './store.ts';
import { showToast, ui } from './ui.ts';

export interface CustomTesterDraft {
  id: string;
  name: string;
  role: string;
  strategy: Strategy;
  viewport: ViewportName;
  /** Saved user name, or '' for signed out. */
  signInAs: string;
  task: string;
}

export interface FormState extends FormValues {
  /** null = follow the saved default until the user moves the slider. */
  testerCount: number | null;
  /** null = auto-planned from strategies, viewports, testerCount and saved users. */
  customTesters: CustomTesterDraft[] | null;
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
  customTesters: null,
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
  return projects.find((project) => project.kind === 'url' && origin && originOf(project.url) === origin);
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
  const custom = formState.customTesters;
  const savedUserNames = chosenUsers(formState, projects).map((user) => user.name);
  const validUserNames = new Set(signInProject(formState, projects)?.signIns.map((user) => user.name) ?? []);
  const customTesters: CustomTesterInput[] | undefined = custom?.map((draft) => ({
    name: draft.name.trim(),
    role: draft.role.trim(),
    strategy: draft.strategy,
    viewport: draft.viewport,
    signInAs: draft.signInAs && validUserNames.has(draft.signInAs) ? draft.signInAs : '',
    ...(draft.task.trim() ? { task: draft.task.trim() } : {}),
  }));
  return {
    target: toSessionTarget(formState, projects),
    instructions: formState.instructions.trim(),
    strategies: formState.strategies,
    viewports: formState.viewports,
    modelRef: model?.ref ?? '',
    testers: custom ? custom.length : (formState.testerCount ?? settings.testers),
    ...(customTesters ? { customTesters } : {}),
    budgetUsd: formState.budgetUsd ?? settings.budgetUsd,
    maxMinutes: formState.maxMinutes,
    signInAs: custom ? undefined : savedUserNames,
    maxTokens: budgetApplies(model?.billing ?? null) ? null : Math.round(formState.maxMillionTokens * 1e6),
  };
}

let nextDraftNumber = 1;
const nextDraftId = () => `draft-${nextDraftNumber++}`;

/** Materializes the current auto-planned testers into editable drafts. */
function materializeTesters(formState: FormState): CustomTesterDraft[] {
  if (formState.customTesters) return formState.customTesters;
  const { projects, settings } = data.get();
  const count = formState.testerCount ?? settings.testers;
  const users = chosenUsers(formState, projects).map((user) => user.name);
  return planTesters(formState.strategies, formState.viewports, count, users).map((plan) => ({
    id: nextDraftId(),
    name: plan.name,
    role: plan.role,
    strategy: plan.strategy,
    viewport: plan.viewport,
    signInAs: plan.signInAs ?? '',
    task: plan.task ?? '',
  }));
}

function nextAutoDraft(formState: FormState, existing: CustomTesterDraft[]): CustomTesterDraft {
  const { projects } = data.get();
  const users = chosenUsers(formState, projects).map((user) => user.name);
  const index = existing.length;
  const planned = planTesters(formState.strategies, formState.viewports, index + 1, users)[index]!;
  const usedNames = new Set(existing.map((draft) => draft.name.trim().toLowerCase()));
  let nameIndex = index;
  let candidate = planned.name;
  while (usedNames.has(candidate.toLowerCase())) candidate = defaultTesterName(++nameIndex);
  return {
    id: nextDraftId(),
    name: candidate,
    role: planned.role,
    strategy: planned.strategy,
    viewport: planned.viewport,
    signInAs: planned.signInAs ?? '',
    task: '',
  };
}

/** Changes the tester count while keeping any customized testers intact. */
export function setTesterCount(nextCount: number): void {
  const clamped = Math.max(1, Math.min(MAX_TESTERS, Math.round(nextCount)));
  const current = form.get();
  if (!current.customTesters) {
    editForm({ testerCount: clamped });
    return;
  }
  const drafts = [...current.customTesters];
  while (drafts.length < clamped) drafts.push(nextAutoDraft(current, drafts));
  editForm({ testerCount: clamped, customTesters: drafts.slice(0, clamped) });
}

export function addCustomTester(): void {
  const current = form.get();
  const drafts = materializeTesters(current);
  if (drafts.length >= MAX_TESTERS) return;
  const next = [...drafts, nextAutoDraft(current, drafts)];
  editForm({ customTesters: next, testerCount: next.length });
}

export function removeCustomTester(index: number): void {
  const current = form.get();
  const drafts = materializeTesters(current);
  if (drafts.length <= 1) return;
  const next = drafts.filter((_, draftIndex) => draftIndex !== index);
  editForm({ customTesters: next, testerCount: next.length });
}

export function updateCustomTester(index: number, patch: Partial<Omit<CustomTesterDraft, 'id'>>): void {
  const current = form.get();
  const drafts = materializeTesters(current);
  const target = drafts[index];
  if (!target) return;
  const nextDraft = { ...target, ...patch };
  // If strategy changed and role was still the previous strategy's default, follow the new default role.
  if (patch.strategy && patch.role === undefined && target.role.trim() === DEFAULT_ROLES[target.strategy])
    nextDraft.role = DEFAULT_ROLES[patch.strategy];
  const next = drafts.map((draft, draftIndex) => (draftIndex === index ? nextDraft : draft));
  editForm({ customTesters: next, testerCount: next.length });
}

export function resetCustomTesters(): void {
  editForm({ customTesters: null });
}

/** Opens the form on a project. A bare address is not in the project list: its URL is filled in. */
export function startSessionFor({ id, kind, url }: Project): void {
  editForm(kind === 'project' ? { mode: 'project', projectId: id } : { mode: 'url', url });
  showView('new');
}

export function prepareRetry(session: SessionSummary): void {
  const { projects, harnesses, harnessState } = data.get();
  if (harnessState === 'loading') return showToast('Still checking models. Try again when detection finishes.');
  const model = findModel(harnesses, session.modelRef);
  if (model?.policy === 'blocked')
    return showToast('The original model is blocked by policy. This run cannot be repeated.');
  if (!model || !harnesses.some((harness) => harness.id === model.harness && harness.status === 'ready')) {
    showToast('Reconnect the original model in Settings before rerunning.');
    showView('settings', { settingsTab: 'agentClis' });
    return;
  }
  editForm({
    mode: selectableProjects(projects).some((project) => project.id === session.projectId) ? 'project' : 'url',
    projectId: session.projectId,
    url: session.targetUrl,
    instructions: session.instructions,
    unusedUserIds: [],
    modelRef: model.ref,
    harness: model.harness,
    modelFilter: '',
    strategies: session.strategies,
    viewports: session.viewports,
    testerCount: Math.max(1, Math.min(MAX_TESTERS, session.testers.length)),
    customTesters: hasCustomTesters(session)
      ? session.testers.map((tester) => ({
          id: nextDraftId(),
          name: tester.name,
          role: tester.role,
          strategy: tester.strategy,
          viewport: tester.viewport,
          signInAs: tester.signInAs ?? '',
          task: tester.task ?? '',
        }))
      : null,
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

function hasCustomTesters(session: SessionSummary): boolean {
  const auto = planTesters(session.strategies, session.viewports, session.testers.length);
  return session.testers.some((tester, index) => {
    const expected = auto[index];
    return (
      !!tester.task ||
      !expected ||
      tester.name !== expected.name ||
      tester.role !== expected.role ||
      tester.strategy !== expected.strategy ||
      tester.viewport !== expected.viewport
    );
  });
}

/** What the original run had, and Probe can no longer supply. */
function retryProblem(formState: FormState, usersOfRun: Set<string>): FormProblem | null {
  const savedUsers = chosenUsers(formState, data.get().projects).map((user) => user.name);
  const missing = [...usersOfRun].filter((name) => !savedUsers.includes(name));
  if (missing.length)
    return {
      field: null,
      message: `The original run was signed in as ${missing.join(', ')}, but that sign-in is gone. Sign in again, or launch without it.`,
    };
  const message = maskedTextError(formState.instructions);
  if (message) return { message, field: 'instructions' };
  const taskMessage = formState.customTesters?.map((tester) => maskedTextError(tester.task)).find(Boolean);
  return taskMessage ? { message: taskMessage, field: 'testers' } : null;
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
    const isInAdvanced = !!problem.field && ['strategies', 'viewports'].includes(problem.field);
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
function showLaunchedSession(session: SessionSummary): void {
  data.set(({ sessions }) =>
    sessions.some((known) => known.id === session.id)
      ? {}
      : { sessions: [{ ...session, ticks: session.ticks ?? [] }, ...sessions] },
  );
  ui.set((state) => ({ expandedProjects: { ...state.expandedProjects, [session.projectId]: true } }));
  selectSession(session.id, 'live', { showAllTesters: false, selectedFindingId: null, findingFilter: 'open' });
  showToast(launchedText(session.testers.length, session.targetUrl));
}
