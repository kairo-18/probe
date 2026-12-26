import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExplorationMap, NetworkEntry, Finding } from '@probe/contract';
import { evidenceFor, markdown, similar, visit, weakness } from '../src/findings.ts';
import { Mask } from '../src/safety.ts';

test('masking can be switched off but never exposes request credentials', () => {
  const off = new Mask(false);
  assert.equal(off.text('card 6011 1111 1111 1117'), 'card 6011 1111 1111 1117');
  assert.match(off.text('Authorization: Bearer abc'), /\[masked\]/);
  assert.match(new Mask().text('card 6011 1111 1111 1117'), /\[masked\]/);
});

test('evidence reads as requests and page facts, not JSON', () => {
  const n = (status: number, durationMs: number) => ({ method: 'POST', path: '/api/bookings/7', status, durationMs }) as NetworkEntry;
  assert.deepEqual(
    evidenceFor([{ type: 'requestCount', method: 'post', path: '/api/bookings/*', min: 2 }, { type: 'textVisible', text: 'Booked' }], [n(201, 912), n(201, 934)], []),
    ['POST /api/bookings/7  201  912 ms', 'POST /api/bookings/7  201  934 ms', 'page shows "Booked"'],
  );
});

test('map nodes flow right, never overlap and keep their place', () => {
  const map: ExplorationMap = { nodes: [], edges: [], journeys: [], coverage: { pagesTested: 0, pagesKnown: 0 } };
  const home = visit(map, '/', 'Home', ['/a', '/b', '/c'], null);
  const before = structuredClone(map.nodes);
  const a = visit(map, '/a', 'A', ['/', '/d'], home, 'Broken');
  visit(map, '/d', 'D', [], a);
  assert.equal(new Set(map.nodes.map((m) => m.x + ',' + m.y)).size, map.nodes.length);
  for (const old of before) assert.deepEqual([old.x, old.y], [map.nodes.find((m) => m.id === old.id)!.x, map.nodes.find((m) => m.id === old.id)!.y]);
  assert.equal(map.nodes.find((m) => m.path === '/d')!.x, 360);
});

test('Markdown export has the sections of the approved design', () => {
  const f = { title: 'T', severity: 'High', verification: 'Verified', runsText: '3 of 3 replays', path: '/p', where: null, steps: ['One', 'Two'], expected: 'E', actual: 'A', evidence: ['GET /x  200  5 ms'], sessionId: 's', t: 91000 } as unknown as Finding;
  assert.equal(markdown(f), '## T\n\nSeverity: High\nStatus: Verified (3 of 3 replays)\nWhere: /p\n\n### Steps\n1. One\n2. Two\n\n### Expected\nE\n\n### Actual\nA\n\n### Evidence\n- `GET /x  200  5 ms`\n\nRecording: probe://s?t=91');
});

test('checks that cannot isolate a bug are refused', () => {
  assert.match(weakness([{ type: 'urlMatches', pattern: '/next' }], [])!, /does not prove/);
  assert.match(weakness([{ type: 'textVisible', text: 'Ref AB-48213' }], [])!, /generated/);
  assert.equal(weakness([{ type: 'textVisible', text: 'Ref AB-48213' }], [{ do: 'fill', target: { css: 'x' }, value: 'AB-48213' }]), null);
  assert.match(weakness([{ type: 'elementText', target: { css: 'x' }, equals: '5' }], [{ do: 'fill', target: { css: 'x' }, value: '5' }])!, /typed/);
  assert.equal(weakness([{ type: 'requestCount', method: 'POST', path: '/x', min: 2 }], []), null);
});

test('similar reports on the same route are questioned, others are not', () => {
  const f = { path: '/manage/FAKE-00000', title: 'Nonexistent booking lookup crashes without a not-found state' } as Finding;
  assert.equal(similar(f, 'Nonexistent booking lookup fails to render a response', '/manage/SKR-NOTREAL'), true);
  assert.equal(similar(f, 'Surname field accepts digits', '/manage/SKR-NOTREAL'), false);
  assert.equal(similar(f, 'Nonexistent booking lookup crashes', '/fares'), false);
});
