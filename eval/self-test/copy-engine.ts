// The engine of the copy of Probe under test: the real one, with a scripted AI, a key in memory instead of the Keychain,
// and a browser that only knows the sample site.
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runEngineProcess } from '../../packages/engine/src/engine/engine-process.ts';
import { defaultDataDir } from '../../packages/engine/src/engine/start-engine.ts';
import { copyEngineOptions } from './copy-options.ts';

/** Replaced by build-copy.ts: where the recorded sessions were made. */
declare const RECORDED_IN: string;

const dataDir = defaultDataDir();
if (!existsSync(path.join(dataDir, 'probe.db'))) useRecordedSessions();
void copyEngineOptions(randomBytes(32))
  .then((options) => runEngineProcess({ dataDir, ...options }))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

/** A new profile starts with a project and finished sessions, so that every view has something to show. */
function useRecordedSessions() {
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(import.meta.dirname, '../recorded'), dataDir, { recursive: true });
  const database = new DatabaseSync(path.join(dataDir, 'probe.db'));
  for (const table of ['folders', 'settings'])
    database.prepare(`UPDATE ${table} SET data = replace(data, ?, ?)`).run(RECORDED_IN, dataDir);
  database.close();
}
