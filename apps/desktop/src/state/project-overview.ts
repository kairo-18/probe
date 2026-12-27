import type { Finding, ProjectBug, ServerMessage } from '@probe/contract';
import { client } from '../api/client.ts';
import { data, showError } from './data-store.ts';

/** Several findings and sessions often change together. */
const REFRESH_DELAY_MS = 400;

const waitingProjects = new Set<string>();
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

/** Fetches the bugs and regression checks of a project, over all its runs. */
export async function loadProjectOverview(projectId: string): Promise<void> {
  try {
    const [bugs, checks] = await Promise.all([
      client().call('project.bugs', { projectId }),
      client().call('regression.list', { projectId }),
    ]);
    data.set((state) => ({ overviews: { ...state.overviews, [projectId]: { bugs, checks } } }));
  } catch (error) {
    showError(error);
  }
}

/** Which runs reported a bug is worked out by the engine, so a change means asking again. */
export function refreshAfter(messages: readonly ServerMessage[]): void {
  for (const message of messages) {
    const projectId = changedProject(message);
    if (projectId) waitingProjects.add(projectId);
  }
  if (!waitingProjects.size) return;
  refreshTimer ??= setTimeout(() => {
    refreshTimer = undefined;
    const projectIds = [...waitingProjects];
    waitingProjects.clear();
    for (const projectId of projectIds) void loadProjectOverview(projectId);
  }, REFRESH_DELAY_MS);
}

function changedProject(message: ServerMessage): string | undefined {
  if (message.type === 'session') return message.session.endedAt ? message.session.projectId : undefined;
  if (message.type !== 'finding') return undefined;
  return data.get().sessions.find((session) => session.id === message.sessionId)?.projectId;
}

export const isFailingCheck = ({ regression }: Finding): boolean =>
  regression?.lastRun?.status === 'Bug present' || regression?.lastRun?.status === 'Returned';

/** What is left to do something about. */
export const isCurrentBug = ({ standing, finding }: ProjectBug): boolean =>
  standing !== 'Gone' && finding.triage !== 'dismissed';
