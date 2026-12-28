// What must stay the same on one side while something happens on the other.
import { type Inventory, readInventory, runOnDevice } from './adb-server.ts';
import { listOwned } from './processes.ts';
import type { Side } from './side.ts';

export interface SideState extends Inventory {
  /** Process ID, start time and program of everything this side runs. */
  processes: string[];
  bootId: string;
}

export async function readState(side: Side): Promise<SideState> {
  // First the device, whose ADB client would otherwise show up as a process.
  const bootId = await runOnDevice(side, ['shell', 'cat', '/proc/sys/kernel/random/boot_id']);
  const inventory = await readInventory(side.serverPort);
  const processes = (await listOwned(side.folder)).map(
    ({ pid, startedAt, program }) => `${pid} ${startedAt} ${program}`,
  );
  return { ...inventory, processes: processes.sort(), bootId };
}

/** The names of what differs, never the values: those hold paths. */
export function changesBetween(before: SideState, after: SideState) {
  const fields = ['protocol', 'devices', 'forwards', 'processes', 'bootId'] as const;
  return fields.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}
