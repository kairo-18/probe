// Decides over recorded rows. Only reads files: no device, no ADB, no SDK.
//   node eval/android/ownership/evaluate.ts [--rows <file>] [--studio <file>] [--run <number>]
// Exits with 0 when G1 passed for emulators, 1 when it did not, and 2 for wrong use or files that cannot be read.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { SetupError } from '../setup-error.ts';
import { readRows } from './evidence.ts';
import { digestRunner } from './identity.ts';
import { decideG1 } from './verdict.ts';

const USAGE = 'Usage: evaluate.ts [--rows <file>] [--studio <file>] [--run <number>]';

process.exitCode = await evaluate().catch((error: unknown) => {
  if (!(error instanceof SetupError)) throw error;
  console.error(error.message);
  return 2;
});

async function evaluate() {
  const flags = parseFlags();
  if (flags.run !== undefined && !/^[1-9]\d{0,5}$/.test(flags.run)) throw new SetupError(USAGE);
  const result = decideG1({
    automated: await readExisting(flags.rows),
    studio: flags.studio ? await readExisting(flags.studio) : [],
    runnerDigest: await digestRunner(),
    ...(flags.run && { run: Number(flags.run) }),
  });
  console.log(JSON.stringify(result, null, 2));
  return result.verdict === 'passed' ? 0 : 1;
}

async function readExisting(file: string) {
  const rows = await readRows(path.resolve(file));
  if (rows.length === 0) throw new SetupError('A results file is missing or empty');
  return rows;
}

function parseFlags() {
  try {
    return parseArgs({
      options: {
        rows: { type: 'string', default: path.join(import.meta.dirname, '..', 'g1-results.jsonl') },
        studio: { type: 'string' },
        run: { type: 'string' },
      },
    }).values;
  } catch {
    throw new SetupError(USAGE);
  }
}
