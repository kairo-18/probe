// Which Probe code made a result. A commit alone would be a false claim while files are not committed.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/** Every run of G0 and G1 appends to its own results, which does not change the code. */
const EVERYTHING_BUT_RESULTS = [
  ':(top)',
  ':(top,exclude)eval/android/results.jsonl',
  ':(top,exclude)eval/android/g1-results.jsonl',
];

/** The commit, with `-dirty` when tracked or new files differ from it. */
export async function readProbeRevision(folder: string) {
  const git = async (...args: string[]) => {
    const options = { cwd: folder, maxBuffer: MAX_OUTPUT_BYTES };
    return (await run('git', ['--no-optional-locks', ...args], options)).stdout.trim();
  };
  const commit = await git('rev-parse', 'HEAD');
  const changes = await git('status', '--porcelain', '--untracked-files=normal', '--', ...EVERYTHING_BUT_RESULTS);
  return changes ? commit + '-dirty' : commit;
}
