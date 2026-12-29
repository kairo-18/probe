import {
  MAX_TESTERS,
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
import { isAndroidUrl, packageOf } from '../lib/android.ts';
import { bareUrl, isDesktopApp } from '../lib/format.ts';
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
  /** Offered only when the engine has Android testing. */
  platform: 'web' | 'android';
  /** null = follow the saved default until the user moves the slider. */
  testerCount: number | null;
  /** null = auto-planned from strategies, viewports, testerCount and saved users. */
  customTesters: CustomTesterDraft[] | null;
  /** Trimmed custom drafts retained until launch or reset, so lowering and raising the count never loses work. */
  stashedTesters: CustomTesterDraft[];
  /** Whether the per-tester editor cards are expanded. */
  isRosterExpanded: boolean;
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
  appPath: '',
  newName: '',
  newPath: '',
  newStartCommand: 'npm run dev',
  instructions: '',
  strategies: ['exploratory', 'edge-cases', 'responsive'],
  viewports: ['desktop', 'phone'],
  testerCount: null,
  customTesters: null,
  stashedTesters: [],
  isRosterExpanded: false,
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
  if (mode === 'create' || mode === 'electron') return undefined;
  const origin = originOf(formState.url);
  return projects.find(
    (project) => project.kind === 'url' && !isAndroidUrl(project.url) && origin && originOf(project.url) === origin,
  );
}

/** A desktop app has windows of one size, and no users that Probe could save. */
export function isDesktopTarget(formState: FormState, projects: readonly Project[]): boolean {
  const mode = effectiveTargetMode(formState, projects);
  return mode === 'electron' || (mode === 'project' && isDesktopApp(selectedProject(formState, projects)?.url ?? ''));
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
  if (mode === 'electron') return { mode, path: formState.appPath.trim() };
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
    viewports: isDesktopTarget(formState, projects) ? ['desktop'] : formState.viewports,
    modelRef: model?.ref ?? '',
    testers: formState.testerCount ?? settings.testers,
    budgetUsd: formState.budgetUsd ?? settings.budgetUsd,
    maxMinutes: formState.maxMinutes,
    signInAs: chosenUsers(formState, projects).map((user) => user.name),
    maxTokens: budgetApplies(model?.billing ?? null) ? null : Math.round(formState.maxMillionTokens * 1e6),
    ...(formState.customTesters ? customRosterInput(formState, formState.customTesters, projects) : {}),
  };
}

/** What a customized roster decides instead of the settings for all testers. */
function customRosterInput(
  formState: FormState,
  drafts: CustomTesterDraft[],
  projects: readonly Project[],
): Partial<LaunchInput> {
  const isDesktop = isDesktopTarget(formState, projects);
  const savedUserNames = new Set(signInProject(formState, projects)?.signIns.map((user) => user.name));
  const customTesters = drafts.map((draft) => ({
    name: draft.name.trim(),
    role: draft.role.trim(),
    strategy: draft.strategy,
    // The draft keeps its viewport, for when a web app is chosen again.
    viewport: isDesktop ? ('desktop' as const) : draft.viewport,
    signInAs: savedUserNames.has(draft.signInAs) ? draft.signInAs : '',
    ...(draft.task.trim() ? { task: draft.task.trim() } : {}),
  }));
  return {
    testers: drafts.length,
    customTesters,
    signInAs: undefined,
    // Not needed when each tester has its own, but the engine expects at least one.
    ...(formState.strategies.length
      ? {}
      : { strategies: [...new Set(customTesters.map((tester) => tester.strategy))] }),
    ...(isDesktop || formState.viewports.length
      ? {}
      : { viewports: [...new Set(customTesters.map((tester) => tester.viewport))] }),
  };
}

let nextDraftNumber = 1;
const nextDraftId = () => `tester-new-${nextDraftNumber++}`;

/** Stable key shared by auto rows and materialized drafts so the first keystroke never remounts an input. */
export const autoRowKey = (index: number): string => `tester-${index}`;

/** Materializes the current auto-planned testers into editable drafts with matching stable keys. */
function materializeTesters(formState: FormState): CustomTesterDraft[] {
  if (formState.customTesters) return formState.customTesters;
  const { projects, settings } = data.get();
  const count = formState.testerCount ?? settings.testers;
  const users = chosenUsers(formState, projects).map((user) => user.name);
  return planTesters(formState.strategies, formState.viewports, count, users).map((plan, index) => ({
    id: autoRowKey(index),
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
  const strategies = formState.strategies.length ? formState.strategies : (['exploratory'] as const);
  const viewports = formState.viewports.length ? formState.viewports : (['desktop'] as const);
  const planned = planTesters(strategies, viewports, index + 1, users)[index]!;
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

/** Changes the tester count while retaining trimmed custom drafts so accidental edits never lose work. */
export function setTesterCount(nextCount: number): void {
  const clamped = Math.max(1, Math.min(MAX_TESTERS, Math.round(nextCount)));
  const current = form.get();
  if (!current.customTesters) {
    editForm({ testerCount: clamped });
    return;
  }
  const drafts = [...current.customTesters];
  const stashed = [...current.stashedTesters];
  if (clamped < drafts.length) {
    const removed = drafts.splice(clamped);
    editForm({ testerCount: clamped, customTesters: drafts, stashedTesters: [...removed, ...stashed] });
    return;
  }
  while (drafts.length < clamped) {
    drafts.push(stashed.shift() ?? nextAutoDraft(current, drafts));
  }
  editForm({ testerCount: clamped, customTesters: drafts, stashedTesters: stashed });
}

export function addCustomTester(): number | null {
  const current = form.get();
  const drafts = materializeTesters(current);
  if (drafts.length >= MAX_TESTERS) return null;
  const stashed = [...current.stashedTesters];
  const next = [...drafts, stashed.shift() ?? nextAutoDraft(current, drafts)];
  editForm({ customTesters: next, stashedTesters: stashed, testerCount: next.length, isRosterExpanded: true });
  return next.length - 1;
}

export function removeCustomTester(index: number): number | null {
  const current = form.get();
  const drafts = materializeTesters(current);
  if (drafts.length <= 1 || !drafts[index]) return null;
  const previous = current.customTesters;
  const removed = drafts[index];
  const next = drafts.filter((_, draftIndex) => draftIndex !== index);
  editForm({ customTesters: next, testerCount: next.length });
  showToast(`Removed ${removed.name.trim() || `tester ${index + 1}`}.`, {
    label: 'Undo',
    run: () => editForm({ customTesters: previous ?? drafts, testerCount: drafts.length, isRosterExpanded: true }),
  });
  return Math.min(index, next.length - 1);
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
  const current = form.get();
  const previous = current.customTesters;
  if (!previous) return;
  const previousStashed = current.stashedTesters;
  editForm({ customTesters: null, stashedTesters: [] });
  showToast('Restored automatic tester assignments.', {
    label: 'Undo',
    run: () =>
      editForm({
        customTesters: previous,
        stashedTesters: previousStashed,
        testerCount: previous.length,
        isRosterExpanded: true,
      }),
  });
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
  const modeOfTarget = isDesktopApp(session.targetUrl) ? 'electron' : 'url';
  editForm({
    platform: 'web',
    mode: selectableProjects(projects).some((project) => project.id === session.projectId) ? 'project' : modeOfTarget,
    projectId: session.projectId,
    ...(modeOfTarget === 'electron' ? { appPath: bareUrl(session.targetUrl) } : { url: session.targetUrl }),
    instructions: session.instructions,
    unusedUserIds: [],
    strategies: session.strategies,
    viewports: isDesktopApp(session.targetUrl) ? form.get().viewports : session.viewports,
    testerCount: Math.max(1, Math.min(MAX_TESTERS, session.testers.length)),
    stashedTesters: [],
    isRosterExpanded: hasCustomTesters(session),
    customTesters: hasCustomTesters(session)
      ? session.testers.map((tester, index) => ({
          id: autoRowKey(index),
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
  const uniqueUsers = [...new Set(session.testers.flatMap((tester) => tester.signInAs ?? []))];
  const auto = planTesters(session.strategies, session.viewports, session.testers.length, uniqueUsers);
  return session.testers.some((tester, index) => {
    const expected = auto[index];
    return (
      !!tester.task ||
      !expected ||
      tester.name !== expected.name ||
      tester.role !== expected.role ||
      tester.strategy !== expected.strategy ||
      tester.viewport !== expected.viewport ||
      (tester.signInAs ?? '') !== (expected.signInAs ?? '')
    );
  });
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
  if (message) return { message, field: 'instructions' };
  const maskedIndex = formState.customTesters?.findIndex((tester) => !!maskedTextError(tester.task)) ?? -1;
  return maskedIndex >= 0
    ? {
        message: maskedTextError(formState.customTesters![maskedIndex]!.task),
        field: 'testers',
        testerIndex: maskedIndex,
      }
    : null;
}

export async function launchSession(): Promise<void> {
  const formState = form.get();
  const model = selectedModel(formState);
  if (formState.launching || !model) return;
  const { projects } = data.get();
  const mode = effectiveTargetMode(formState, projects);
  const input = toLaunchInput(formState);
  const problem =
    formProblem({ ...formState, mode, viewports: input.viewports }, !!model, !!selectedProject(formState, projects)) ??
    usersProblem(input.signInAs?.length ?? 0, input.testers);
  if (problem) {
    const isInAdvanced = !!problem.field && ['strategies', 'viewports'].includes(problem.field);
    const shouldExpandRoster = problem.testerIndex !== undefined;
    form.set({
      problem,
      ...(isInAdvanced ? { isAdvancedOpen: true } : {}),
      ...(shouldExpandRoster ? { isRosterExpanded: true } : {}),
    });
    return;
  }
  form.set({ problem: null, launching: true });
  try {
    const session = await client().call('session.launch', input);
    form.set({ launching: false, stashedTesters: [] });
    // The new project exists now: launching again must not create it twice.
    if (mode === 'create') form.set({ mode: 'project', projectId: session.projectId, newName: '', newPath: '' });
    if (mode === 'electron') form.set({ mode: 'project', projectId: session.projectId });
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
