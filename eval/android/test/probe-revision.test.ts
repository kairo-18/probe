import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readProbeRevision } from '../probe-revision.ts';

test('names the commit, and says when the code differs from it', async (context) => {
  const repository = await mkdtemp(path.join(tmpdir(), 'probe-revision-'));
  context.after(() => rm(repository, { recursive: true, force: true }));
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];
  const git = (...args: string[]) =>
    execFileSync('git', [...identity, ...args], { cwd: repository, encoding: 'utf8' }).trim();
  const folder = path.join(repository, 'eval/android');
  const results = ['results.jsonl', 'g1-results.jsonl'].map((name) => path.join(folder, name));
  await mkdir(folder, { recursive: true });
  for (const file of results) await writeFile(file, '{}\n');
  await mkdir(path.join(folder, 'ownership'));
  await writeFile(path.join(folder, 'ownership/run.ts'), 'before');
  await writeFile(path.join(repository, 'code.ts'), 'before');
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '--message', 'first');
  const commit = git('rev-parse', 'HEAD');
  assert.equal(await readProbeRevision(folder), commit);

  // As a run that writes to its default file, and the Studio check that has to name the same revision after it.
  for (const file of results) {
    await appendFile(file, '{}\n');
    assert.equal(await readProbeRevision(path.join(folder, 'ownership')), commit);
  }

  // Beside the results, only these two files are left out.
  for (const file of ['ownership/run.ts', 'g1-studio.jsonl', 'ownership/g1-results.jsonl']) {
    await writeFile(path.join(folder, file), 'after');
    assert.equal(await readProbeRevision(folder), commit + '-dirty', file);
    git('clean', '--quiet', '--force');
    git('checkout', '--quiet', '--', 'eval/android/ownership');
  }
  assert.equal(await readProbeRevision(folder), commit);

  // Outside the folder, and new instead of changed: both count.
  await writeFile(path.join(repository, 'new.ts'), 'new');
  assert.equal(await readProbeRevision(folder), commit + '-dirty');
  await rm(path.join(repository, 'new.ts'));
  await writeFile(path.join(repository, 'code.ts'), 'after');
  assert.equal(await readProbeRevision(folder), commit + '-dirty');
});
