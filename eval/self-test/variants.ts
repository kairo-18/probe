import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { buildCopy, COPIES, recordSessions } from './build-copy.ts';
import { SEEDED_PROBE_BUGS } from './seeded-bugs.ts';

/** Copies of Probe with all seeded bugs, with none, and with one of them fixed each. Delete `folder` afterwards. */
export async function buildVariants() {
  mkdirSync(COPIES, { recursive: true });
  const folder = mkdtempSync(path.join(COPIES, 'variants-'));
  const recorded = await recordSessions();
  const buggy = path.join(folder, 'probe-copy');
  const clean = path.join(folder, 'clean');
  const oneFixed: Record<string, string> = {};
  try {
    await buildCopy({ out: buggy, fixed: [], recorded });
    await buildCopy({ out: clean, fixed: 'all', recorded });
    for (const { id } of SEEDED_PROBE_BUGS) {
      oneFixed[id] = path.join(folder, 'fixed-' + id);
      await buildCopy({ out: oneFixed[id], fixed: [id], recorded });
    }
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  } finally {
    rmSync(recorded, { recursive: true, force: true });
  }
  return { folder, buggy, clean, oneFixed };
}
