import type { HarnessId, LaunchInput, ModelInfo, Project } from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import { type FormValues, budgetApplies, formError, launchedText } from '../lib/plan.ts';
import { defaultModel, findModel } from '../lib/models.ts';
import { data, selectSession } from './actions.ts';
import { createStore } from './store.ts';
import { toast, ui } from './ui.ts';

export interface FormState extends FormValues {
  /** null = follow the saved default until the user moves the slider. */
  count: number | null; budget: number | null; mins: number;
  /** Millions. Used for models that are not billed per use; those stop at the budget instead. */
  mtok: number;
  modelRef: string | null; harness: HarnessId | null; filter: string;
  err: string; launching: boolean;
}
/** Lives outside the view: the form keeps its values after launch. */
export const form = createStore<FormState>({
  mode: 'project', projectId: '', url: 'http://localhost:3000', newName: '', newPath: '', newCmd: 'npm run dev', text: '',
  strats: ['exploratory', 'edge-cases', 'responsive'], views: ['desktop', 'phone'], count: null, budget: null, mins: 10, mtok: 10, modelRef: null, harness: null, filter: '', err: '', launching: false,
});
export const edit = (patch: Partial<FormState>): void => form.set({ err: '', ...patch });

export const pickable = (projects: readonly Project[]): Project[] => projects.filter((p) => p.kind === 'project');
/** Without projects there is nothing to pick, so the first run starts on "New project". */
export const modeOf = (f: FormState, projects: readonly Project[]): FormState['mode'] => (f.mode === 'project' && !pickable(projects).length ? 'create' : f.mode);
export const projectOf = (f: FormState, projects: readonly Project[]): Project | undefined => { const l = pickable(projects); return l.find((p) => p.id === f.projectId) ?? l[0]; };
export function modelOf(f: FormState): ModelInfo | null {
  const d = data.get(), own = findModel(d.harnesses, f.modelRef);
  return own && own.policy !== 'blocked' ? own : defaultModel(d.harnesses, d.settings);
}
export function toInput(f: FormState): LaunchInput {
  const model = modelOf(f);
  const { projects, settings } = data.get(), mode = modeOf(f, projects), url = f.url.trim().replace(/\/$/, '');
  return {
    target: mode === 'project' ? { mode, projectId: projectOf(f, projects)?.id ?? '' } : mode === 'create' ? { mode, name: f.newName.trim(), path: f.newPath.trim(), startCommand: f.newCmd.trim(), url } : { mode, url },
    instructions: f.text.trim(), strategies: f.strats, viewports: f.views, modelRef: model?.ref ?? '',
    testers: f.count ?? settings.testers, budgetUsd: f.budget ?? settings.budgetUsd, maxMinutes: f.mins,
    maxTokens: budgetApplies(model?.billing ?? null) ? null : f.mtok * 1e6,
  };
}
export async function launch(): Promise<void> {
  const f = form.get();
  if (f.launching) return;
  const { projects } = data.get();
  const err = formError({ ...f, mode: modeOf(f, projects) }, !!modelOf(f), !!projectOf(f, projects));
  if (err) { form.set({ err }); return; }
  form.set({ err: '', launching: true });
  try {
    const s = await client().call('session.launch', toInput(f));
    form.set({ launching: false, ...(modeOf(f, projects) === 'create' ? { mode: 'project' as const, projectId: s.projectId, newName: '', newPath: '' } : {}) });
    data.set((d) => (d.sessions.some((x) => x.id === s.id) ? {} : { sessions: [{ ...s, ticks: s.ticks ?? [] }, ...d.sessions] }));
    ui.set((u) => ({ openP: { ...u.openP, [s.projectId]: true } }));
    selectSession(s.id, 'live', { grid: false, fsel: null, ff: 'open' });
    toast(launchedText(s.testers.length, s.targetUrl));
  } catch (e) { form.set({ launching: false, err: messageOf(e) }); }
}
