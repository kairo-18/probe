// Proves without a model that every seeded bug shows in each replay, and in none once it is fixed.
//   node eval/self-test/verify-seeds.ts [--replays 10] [--out file]
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { Finding } from '../../packages/contract/src/index.ts';
import { VIEWPORTS } from '../../packages/contract/src/index.ts';
import { toElectronAddress } from '../../packages/engine/src/electron/electron-address.ts';
import { ElectronApps } from '../../packages/engine/src/electron/electron-apps.ts';
import { verifyByReplay } from '../../packages/engine/src/findings/replay-verification.ts';
import { buildVariants } from './variants.ts';
import { REFERENCE_REPLAYS } from './reference-replays.ts';
import { SEEDED_PROBE_BUGS } from './seeded-bugs.ts';

const { values } = parseArgs({ options: { replays: { type: 'string', default: '10' }, out: { type: 'string' } } });
const replayCount = Number(values.replays);
const variants = await buildVariants();
const apps = new ElectronApps();
const rows = [];
try {
  for (const { id, title } of SEEDED_PROBE_BUGS) {
    const [withBug, fixed] = await Promise.all([replay(id, variants.buggy), replay(id, variants.oneFixed[id] ?? '')]);
    const row = {
      id,
      title,
      withBug: withBug.reproduced,
      fixed: fixed.reproduced,
      of: replayCount,
      notes: [withBug.note, fixed.note],
    };
    rows.push(row);
    console.log(
      `${id}  with the bug ${row.withBug} of ${row.of}, fixed ${row.fixed} of ${row.of}  ${title}`,
      withBug.note ?? '',
    );
  }
} finally {
  await apps.close();
  rmSync(variants.folder, { recursive: true, force: true });
}
if (values.out) {
  mkdirSync(path.dirname(values.out), { recursive: true });
  writeFileSync(values.out, JSON.stringify(rows, null, 2) + '\n');
}
const isProven = rows.every((row) => row.withBug === replayCount && row.fixed === 0);
console.log(isProven ? 'All seeded bugs are proven.' : 'NOT PROVEN');
process.exit(isProven ? 0 : 1);

/** The same replays that judge a finding of a tester. */
async function replay(id: string, folder: string) {
  const { actions, checks } = REFERENCE_REPLAYS[id] ?? { actions: [], checks: [] };
  const finding = {
    repro: { actions, checks },
    replays: { planned: replayCount, completed: 0, reproduced: 0 },
    viewport: VIEWPORTS.desktop,
  } as unknown as Finding;
  await verifyByReplay((options) => apps.open(options), {
    finding,
    actions,
    targetUrl: toElectronAddress(folder),
    localOnly: true,
    instructions: '',
    onProgress: () => {},
    signal: new AbortController().signal,
  });
  return { reproduced: finding.replays.reproduced, note: finding.verificationNote };
}
