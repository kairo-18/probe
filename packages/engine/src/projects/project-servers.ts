import { type ChildProcess, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Project } from '@probe/contract';
import { terminateProcessGroup } from '../shared/terminate-process.ts';
import { OutputTail } from './output-tail.ts';

const READY_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 300;

interface ProjectServer {
  process: ChildProcess;
  output: OutputTail;
}

/** Runs the start command of projects under test while a session or a verification needs them. */
export class ProjectServers {
  private readonly servers = new Map<string, ProjectServer>();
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
      else if (hasExited(server.process))
        throw Error('Start command exited before the app was ready.' + server.output.describe());
      await sleep(POLL_INTERVAL_MS);
    }
    if (shouldGiveUp()) return;
    const output = this.servers.get(project.id)?.output.describe() ?? '';
    throw Error(`${project.url} did not respond in 60 seconds.` + output);
  }

  stopIfUnused(projectId: string) {
    const server = this.servers.get(projectId);
    if (!server || this.isProjectInUse(projectId)) return;
    this.servers.delete(projectId);
    const stopped = terminateProcessGroup(server.process);
    this.stopping.set(projectId, stopped);
    void stopped.finally(() => this.stopping.delete(projectId));
  }

  async stopAll() {
    for (const projectId of this.servers.keys()) this.stopIfUnused(projectId);
    await Promise.allSettled(this.stopping.values());
  }

  private async start(projectId: string, command: string, cwd: string) {
    const server = spawnProjectCommand(command, cwd);
    const entry = { process: server, output: new OutputTail(server.stdout, server.stderr) };
    this.servers.set(projectId, entry);
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('spawn', resolve);
        server.once('error', reject);
      });
    } catch (error) {
      if (this.servers.get(projectId) === entry) this.servers.delete(projectId);
      throw error;
    }
  }
}

function spawnProjectCommand(command: string, cwd: string) {
  if (process.platform === 'win32') {
    const shell = process.env.COMSPEC || 'cmd.exe';
    return spawn(shell, ['/d', '/s', '/c', command], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  }
  return spawn('/bin/sh', ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

const hasExited = ({ exitCode, signalCode }: ChildProcess) => exitCode !== null || signalCode !== null;

/** Any answer counts, also an error page. */
async function isResponding(url: string) {
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(1000) });
    return response.status > 0;
  } catch {
    return false;
  }
}
