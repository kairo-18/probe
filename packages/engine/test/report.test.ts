import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExplorationMap, NetworkEntry, Finding } from '@probe/contract';
import { recordVisit } from '../src/exploration/exploration-map.ts';
import { isSimilar } from '../src/findings/duplicates.ts';
import { describeEvidence } from '../src/findings/evidence.ts';
import { toMarkdown } from '../src/findings/export-findings.ts';
import { explainWeakChecks } from '../src/findings/weak-checks.ts';
import { SecretMask } from '../src/safety/secret-mask.ts';

test('masking can be switched off but never exposes request credentials', () => {
  const off = new SecretMask(false);
  assert.equal(off.maskText('card 6011 1111 1111 1117'), 'card 6011 1111 1111 1117');
  assert.match(off.maskText('Authorization: Bearer abc'), /\[masked\]/);
  assert.match(new SecretMask().maskText('card 6011 1111 1111 1117'), /\[masked\]/);
});

test('evidence reads as requests and page facts, not JSON', () => {
  const n = (status: number, durationMs: number) =>
    ({ method: 'POST', path: '/api/bookings/7', status, durationMs }) as NetworkEntry;
  assert.deepEqual(
    describeEvidence(
      [
        { type: 'requestCount', method: 'post', path: '/api/bookings/*', min: 2 },
        { type: 'textVisible', text: 'Booked' },
      ],
      [n(201, 912), n(201, 934)],
      [],
    ),
    ['POST /api/bookings/7  201  912 ms', 'POST /api/bookings/7  201  934 ms', 'page shows "Booked"'],
  );
});

test('map nodes flow right, never overlap and keep their place', () => {
  const map: ExplorationMap = { nodes: [], edges: [], journeys: [], coverage: { pagesTested: 0, pagesKnown: 0 } };
  const home = recordVisit(map, { path: '/', title: 'Home', links: ['/a', '/b', '/c'] });
  const before = structuredClone(map.nodes);
  const a = recordVisit(map, { path: '/a', title: 'A', links: ['/', '/d'], previousNodeId: home, state: 'Broken' });
  recordVisit(map, { path: '/d', title: 'D', links: [], previousNodeId: a });
  assert.equal(new Set(map.nodes.map((m) => m.x + ',' + m.y)).size, map.nodes.length);
  for (const old of before)
    assert.deepEqual(
      [old.x, old.y],
      [map.nodes.find((m) => m.id === old.id)!.x, map.nodes.find((m) => m.id === old.id)!.y],
    );
  assert.equal(map.nodes.find((m) => m.path === '/d')!.x, 360);
});

test('Markdown export has the sections of the approved design', () => {
  const f = {
    title: 'T',
    severity: 'High',
    verification: 'Verified',
    runsText: '3 of 3 replays',
    path: '/p',
    where: null,
    steps: ['One', 'Two'],
    expected: 'E',
    actual: 'A',
    evidence: ['GET /x  200  5 ms'],
    sessionId: 's',
    t: 91000,
  } as unknown as Finding;
  assert.equal(
    toMarkdown(f),
    '## T\n\nSeverity: High\nStatus: Verified (3 of 3 replays)\nWhere: /p\n\n### Steps\n1. One\n2. Two\n\n### Expected\nE\n\n### Actual\nA\n\n### Evidence\n- `GET /x  200  5 ms`\n\nRecording: probe://s?t=91',
  );
});

test('checks that cannot isolate a bug are refused', () => {
  assert.match(explainWeakChecks([{ type: 'urlMatches', pattern: '/next' }], [], '')!, /does not prove/);
  assert.match(explainWeakChecks([{ type: 'textVisible', text: 'Ref AB-48213' }], [], '')!, /generated/);
  assert.equal(
    explainWeakChecks(
      [{ type: 'textVisible', text: 'Ref AB-48213' }],
      [{ do: 'fill', target: { css: 'x' }, value: 'AB-48213' }],
      '',
    ),
    null,
  );
  assert.match(
    explainWeakChecks(
      [{ type: 'elementText', target: { css: 'x' }, equals: '5' }],
      [{ do: 'fill', target: { css: 'x' }, value: '5' }],
      '',
    )!,
    /typed/,
  );
  assert.equal(explainWeakChecks([{ type: 'requestCount', method: 'POST', path: '/x', min: 2 }], [], ''), null);
});

test('similar reports on the same route, and the same words anywhere, are questioned', () => {
  const f = {
    path: '/manage/FAKE-00000',
    title: 'Nonexistent booking lookup crashes without a not-found state',
  } as Finding;
  assert.equal(
    isSimilar(f, { title: 'Nonexistent booking lookup fails to render a response', path: '/manage/SKR-NOTREAL' }),
    true,
  );
  assert.equal(isSimilar(f, { title: 'Surname field accepts digits', path: '/manage/SKR-NOTREAL' }), false);
  assert.equal(isSimilar(f, { title: 'Nonexistent booking lookup crashes', path: '/fares' }), false);
  assert.equal(isSimilar(f, { title: f.title, path: '/manage/ZZZZ9' }), true, 'the same words on another page');
});
