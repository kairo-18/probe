import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { firstPrompt, systemPrompt } from '../src/tester/prompts.ts';
import { TOOLS } from '../src/tester/tools/tool-definitions.ts';
import { REFERENCE_REPLAYS } from '../../../eval/self-test/reference-replays.ts';
import { SEEDED_PROBE_BUGS } from '../../../eval/self-test/seeded-bugs.ts';

const FOLDER = join(import.meta.dirname, '../../../eval/self-test');
const DESKTOP = join(import.meta.dirname, '../../../apps/desktop');

test('the seeded bugs of Probe are the ones that were frozen before the live runs', () => {
  const { sha256 } = JSON.parse(readFileSync(join(FOLDER, 'frozen-bugs.json'), 'utf8')) as { sha256: string };
  const source = readFileSync(join(FOLDER, 'seeded-bugs.ts'));
  assert.equal(createHash('sha256').update(source).digest('hex'), sha256);
  assert.equal(SEEDED_PROBE_BUGS.length, 8);
});

test('every seeded bug still fits the source, and has a replay that proves it', () => {
  for (const { id, file, right, wrong } of SEEDED_PROBE_BUGS) {
    const source = readFileSync(join(DESKTOP, file), 'utf8');
    assert.equal(source.split(right).length, 2, `${id}: once in ${file}`);
    assert.ok(!source.includes(wrong), `${id} is not in Probe itself`);
    assert.ok(REFERENCE_REPLAYS[id]);
  }
});

test('no prompt or tool text mentions a seeded bug', () => {
  const tester = { name: 'Wren', role: 'First-time visitor', w: 1280, h: 800, strategy: 'exploratory' } as Parameters<
    typeof systemPrompt
  >[0];
  const session = { targetUrl: 'electron:///app', testers: [tester] } as Parameters<typeof firstPrompt>[0];
  const texts = [
    systemPrompt(tester, 'electron:///app'),
    firstPrompt(session, tester, '', '', ''),
    JSON.stringify(TOOLS),
  ].join('\n');
  assert.doesNotMatch(texts, /playwright|sign-up"|rename|keyboard shortcuts|undo|dismiss|network tab/i);
});
