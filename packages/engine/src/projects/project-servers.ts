import { type ChildProcess, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Project } from '@probe/contract';
import { terminateProcessGroup } from '../shared/terminate-process.ts';

const READY_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 300;

/** Runs the start command of projects under test while a session or a verification needs them. */
export class ProjectServers {
  private readonly servers = new Map<string, ChildProcess>();
  private readonly stopping = new Map<string, Promise<void>>();
  private readonly shutdown: AbortSignal;
  private readonly isProjectInUse: (projectId: string) => boolean;

  constructor(shutdown: AbortSignal, isProjectInUse: (projectId: string) => boolean) {
    this.shutdown = shutdown;
    this.isProjectInUse = isProjectInUse;
  }

  /** Resolves once the project answers, starting it if it does not. Returns early when `isCancelled`. */
  async ensureReady(project: Project, isCancelled: () => boolean = () => false) {
    if (!project.startCommand || !project.path) return;
    await this.stopping.get(project.id);
    const shouldGiveUp = () => this.shutdown.aborted || isCancelled();

    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < deadline && !shouldGiveUp()) {
      if ((await isResponding(project.url)) || shouldGiveUp()) return;
      const server = this.servers.get(project.id);
      if (!server) await this.start(project.id, project.startCommand, project.path);
      else if (server.exitCode !== null) throw Error('Start command exited before the app was ready');
      await sleep(POLL_INTERVAL_MS);
    }
    throw Error('Project did not respond in 60 seconds');
  }

  stopIfUnused(projectId: string) {
    const server = this.servers.get(projectId);
    if (!server || this.isProjectInUse(projectId)) return;
    this.servers.delete(projectId);
    const stopped = terminateProcessGroup(server);
    this.stopping.set(projectId, stopped);
    void stopped.finally(() => this.stopping.delete(projectId));
  }

  async stopAll() {
    for (const projectId of this.servers.keys()) this.stopIfUnused(projectId);
    await Promise.allSettled(this.stopping.values());
  }

  private async start(projectId: string, command: string, cwd: string) {
    const server = spawn('/bin/sh', ['-c', command], { cwd, detached: true, stdio: 'ignore' });
    this.servers.set(projectId, server);
    await new Promise<void>((resolve, reject) => {
      server.once('spawn', resolve);
      server.once('error', reject);
    });
  }
}

/** Any answer counts, also an error page. */
async function isResponding(url: string) {
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(1000) });
    return response.status > 0;
  } catch {
    return false;
  }
}
