// Looks before anything starts and keeps looking while it runs. It only reads the process list and the open ports.
import { SetupError } from '../setup-error.ts';
import { findForeignTools, listListeningPorts, listProcesses } from './processes.ts';

const DEFAULT_ADB_PORT = 5037;
/** The default ADB server, and every port a developer's emulator normally uses. */
const DEVELOPER_PORTS = [DEFAULT_ADB_PORT, ...Array.from({ length: 32 }, (_, index) => 5554 + index)];

export async function requireQuietHost(runFolder: string, neededPorts: number[] = []) {
  const [processes, ports] = await Promise.all([listProcesses(), listListeningPorts()]);
  const refusal = findConflict(findForeignTools(processes, runFolder).length, ports, neededPorts);
  if (refusal) throw new SetupError(refusal);
}

/** While the run lasts, the ports of its own devices are open. Strangers and the default server still end it. */
export async function findStranger(runFolder: string) {
  const [processes, ports] = await Promise.all([listProcesses(), listListeningPorts()]);
  return findForeignTools(processes, runFolder).length > 0 || ports.has(DEFAULT_ADB_PORT);
}

export function findConflict(foreignTools: number, openPorts: Set<number>, neededPorts: number[]) {
  if (foreignTools > 0) return 'Android tools or Android Studio are running. Nothing was started or touched';
  const taken = [...DEVELOPER_PORTS, ...neededPorts].filter((port) => openPorts.has(port));
  return taken.length > 0 ? `Ports in use: ${[...new Set(taken)].join(', ')}. Nothing was started or touched` : null;
}
