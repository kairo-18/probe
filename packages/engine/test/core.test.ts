import test from 'node:test';
import assert from 'node:assert/strict';
import { Mask, scope, routeKey, destructive } from '../src/safety.ts';
import { plan } from '../src/engine.ts';
import { modelInfo } from '../src/harness.ts';
import { duplicate, exportFindings } from '../src/findings.ts';
import { compact, checks } from '../src/tools.ts';
import type { Finding, LaunchInput, SessionSummary } from '@probe/contract';

test('private scope, metadata exclusions and URL identity', async () => {
  for (const host of ['127.0.0.1', '[::1]', '[::ffff:192.168.1.1]', '172.31.2.1', '10.0.0.1', '[fd12::1]'])
    await scope('http://' + host, true);
  for (const host of ['[fe80::1]', '169.254.169.254', '[::ffff:169.254.169.254]', '[fd00:ec2::254]', '100.100.100.200'])
    await assert.rejects(scope('http://' + host, false));
  await assert.rejects(scope('https://1.1.1.1', true), /Local addresses/);
  await assert.rejects(scope('http://localhost:99', true, 'http://localhost:98'));
  await assert.rejects(scope('file:///tmp/x', false));
  assert.equal(routeKey('/orders/2395?debug=1'), '/orders/:id');
  assert.equal(destructive('Delete account', 'buy tickets'), true);
  assert.equal(destructive('Delete account', 'delete test account'), false);
});
test('masking Luhn, password, headers and processor examples', () => {
  const mask = new Mask();
  mask.values.add('secret phrase');
  const s = mask.text(
    'secret%20phrase\nPassword: secret phrase\nCookie: id=345\nAuthorization: Bearer abc\n4012 8888 8888 1881\n4242 4242 4242 4242',
  );
  assert.doesNotMatch(s, /secret|345|abc|4012/);
  assert.match(s, /4242/);
});
test('billing and provider restrictions', () => {
  assert.equal(modelInfo('pi', 'anthropic', 'm', 'm', true, 'oauth').policy, 'blocked');
  assert.equal(modelInfo('pi', 'zai-coding-plan', 'm', 'm', true, 'key').policy, 'blocked');
  assert.equal(modelInfo('opencode', 'zai-coding-plan', 'm', 'm', false, 'key').policy, 'caution');
  assert.equal(modelInfo('pi', 'openai', 'm', 'm', true, 'key').billing, 'api');
  assert.equal(modelInfo('pi', 'openai', 'm', 'm', true).billing, 'unknown');
});
test('launch plan rotates non-phone sizes after full rounds', () => {
  const input: LaunchInput = {
    target: { mode: 'url', url: 'http://localhost' },
    modelRef: 'pi:fake/script',
    instructions: "Don't stop",
    budgetUsd: 5,
    maxTokens: null,
    maxMinutes: 5,
    testers: 6,
    strategies: ['exploratory', 'responsive', 'edge-cases'],
    viewports: ['desktop', 'tablet', 'phone'],
  };
  const p = plan(input, 'http://localhost');
  assert.deepEqual(
    p.testers.map((t) => t.viewport),
    ['desktop', 'phone', 'desktop', 'tablet', 'phone', 'tablet'],
  );
  assert.deepEqual(
    p.testers.map((t) => t.name),
    ['Wren', 'Otis', 'Juno', 'Pike', 'Sol', 'Mara'],
  );
  assert.match(p.command, /--model 'pi:fake\/script'/);
  assert.ok(plan({ ...input, viewports: ['phone'] }, '').testers.every((t) => t.w === 390));
});
test('checks, compact controls, duplicate reports and export escaping', () => {
  assert.throws(() => checks.parse([]));
  assert.throws(() => checks.parse([{ type: 'elementText', target: { role: 'button' } }]));
  const snap = compact('abc\n'.repeat(2000) + '- button "Go" [ref=f2e2]');
  assert.ok(snap.includes('f2e2') && snap.length <= 5000);
  const f = {
    path: '/x',
    title: 'Unexpected blank page',
    repro: { checks: [{ type: 'blankPage' }] },
    expected: 'expected',
    actual: 'actual',
    verification: 'Verified',
    steps: ['step\nthrow new Error()'],
    where: null,
    evidence: [],
    t: 1000,
    sessionId: 's',
    severity: 'Low',
  } as unknown as Finding;
  assert.ok(duplicate(f, 'different', '/y', [{ type: 'blankPage' }]));
  assert.ok(duplicate(f, 'Unexpected blank page appears', '/x', [{ type: 'horizontalOverflow' }]));
  assert.ok(!duplicate(f, 'Another', '/x', [{ type: 'horizontalOverflow' }]));
  const session = () => ({ targetUrl: 'http://localhost' }) as SessionSummary;
  assert.equal(JSON.parse(exportFindings([f], 'JSON', session))[0].status, 'Verified');
  assert.match(exportFindings([f], 'Markdown', session), /probe:\/\/s\?t=1/);
  assert.doesNotMatch(exportFindings([f], 'Playwright stub', session), /\nthrow/);
});
