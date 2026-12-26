import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeHandoffScript } from '../src/findings/agent-handoff.ts';

test('a bug reaches the agent as data: no shell expansion, no control characters, working probe command', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "probe hand'off-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'my app'),
    out = join(root, 'out.txt'),
    agent = join(root, 'agent');
  mkdirSync(project);
  writeFileSync(agent, `#!/bin/sh\nprintf '%s\\n' "$PWD" "$#" "$1" > "${out}"\nprobe sessions --json >> "${out}"\n`);
  chmodSync(agent, 0o700);
  const script = writeHandoffScript({
    dataDir: join(root, 'data'),
    projectDir: project,
    agent: { id: 'claude-code', path: agent },
    prompt: "Fix it's $(touch pwned) `id`\u0003\u001b[A\nline 2",
  });
  execFileSync(script);
  const [cwd, argc, ...rest] = readFileSync(out, 'utf8').split('\n');
  assert.equal(cwd, project);
  assert.equal(argc, '1');
  assert.deepEqual(rest.slice(0, 3), ["Fix it's $(touch pwned) `id`[A", 'line 2', '[]']);
});
