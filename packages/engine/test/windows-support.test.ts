import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeHandoffScript } from '../src/findings/agent-handoff.ts';
import { findExecutable } from '../src/harness/executables.ts';

test('findExecutable resolves PATHEXT commands on Windows without POSIX execute bits', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'probe-win-exec-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cmdFile = join(root, 'claude.cmd');
  writeFileSync(cmdFile, '@echo off\r\n');

  const previousPath = process.env.PATH;
  const previousPathExt = process.env.PATHEXT;
  t.after(() => {
    process.env.PATH = previousPath;
    if (previousPathExt === undefined) delete process.env.PATHEXT;
    else process.env.PATHEXT = previousPathExt;
  });

  process.env.PATH = root;
  process.env.PATHEXT = '.EXE;.CMD;.BAT';
  assert.equal(findExecutable('claude', 'win32'), cmdFile);
  assert.equal(findExecutable(cmdFile, 'win32'), cmdFile);
  assert.equal(findExecutable('missing-tool', 'win32'), null);
});

test('writeHandoffScript writes a Windows cmd and PowerShell runner that reads prompt.md verbatim', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'probe-win-handoff-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const projectDir = join(root, "my's app");
  const dataDir = join(root, 'data');
  const agentPath = join(root, 'claude.cmd');
  mkdirSync(projectDir);
  writeFileSync(agentPath, '@echo off\r\n');

  const script = writeHandoffScript(
    {
      dataDir,
      projectDir,
      agent: { id: 'claude-code', path: agentPath },
      prompt: '-leading dash $(calc.exe) `id`\u0003\nline 2',
    },
    'win32',
  );

  assert.equal(script.endsWith('Fix bug.cmd'), true);
  assert.equal(existsSync(script), true);
  assert.equal(existsSync(join(dataDir, 'bin', 'probe.cmd')), true);

  const handoffDir = join(script, '..');
  const runner = readFileSync(join(handoffDir, 'run.ps1'), 'utf8');
  const promptText = readFileSync(join(handoffDir, 'prompt.md'), 'utf8');
  assert.equal(promptText, ' -leading dash $(calc.exe) `id`\nline 2');
  assert.match(runner, /ReadAllText/);
  assert.match(runner, /my''s app/);
  assert.equal(runner.includes('calc.exe'), false);
});
