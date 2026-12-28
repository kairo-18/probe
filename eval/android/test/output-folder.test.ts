import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createOutputFolder } from '../../../fixtures/android/output-folder.ts';

test('test keys and APKs never land in the repository', async (context) => {
  const folder = await realpath(await mkdtemp(path.join(tmpdir(), 'probe-output-')));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const repository = path.join(folder, 'repository');
  await mkdir(repository);
  await symlink(repository, path.join(folder, 'link'));
  await symlink(path.join(repository, 'none'), path.join(folder, 'broken-link'));
  const linkedRepository = path.join(folder, 'link');
  for (const inside of ['repository', 'repository/new/out', 'repository/..sneaky', 'link', 'link/new/out']) {
    for (const name of [repository, linkedRepository]) {
      await assert.rejects(createOutputFolder(path.join(folder, inside), name), /outside the repository/);
    }
  }
  await assert.rejects(createOutputFolder(path.join(folder, 'broken-link'), repository), /broken link/);
  assert.deepEqual(await readdir(repository), []);

  const out = path.join(folder, 'repository-out/new');
  assert.equal(await createOutputFolder(out, repository), out);
  await writeFile(path.join(out, 'app.apk'), '');
  await assert.rejects(createOutputFolder(out, repository), /empty folder/);
});

test('the repository is recognised under the other path of its volume', async (context) => {
  const folder = await realpath(await mkdtemp(path.join(tmpdir(), 'probe-output-')));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const otherFolder = path.join('/System/Volumes/Data', folder);
  if (!existsSync(otherFolder)) return context.skip('no other path to the temporary folder');
  const repository = path.join(folder, 'repository');
  const otherRepository = path.join(otherFolder, 'repository');
  await mkdir(repository);
  for (const inside of ['', 'output', 'new/out', '..sneaky']) {
    await assert.rejects(createOutputFolder(path.join(otherRepository, inside), repository), /outside the repository/);
    await assert.rejects(createOutputFolder(path.join(repository, inside), otherRepository), /outside the repository/);
  }
  assert.deepEqual(await readdir(repository), []);

  const out = path.join(otherFolder, 'out');
  assert.equal(await createOutputFolder(out, repository), out);
});
