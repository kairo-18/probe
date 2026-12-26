import test from 'node:test';
import assert from 'node:assert/strict';
import { routeKey } from '../src/exploration/page-identity.ts';
import { isDuplicate } from '../src/findings/duplicates.ts';
import { exportFindings } from '../src/findings/export-findings.ts';
import { describeModel } from '../src/harness/model-info.ts';
import { isForbiddenDestructiveControl } from '../src/safety/destructive-controls.ts';
import { assertUrlInScope } from '../src/safety/network-scope.ts';
import { SecretMask } from '../src/safety/secret-mask.ts';
import { maskTypedSecrets, maskUserText } from '../src/safety/user-text-secrets.ts';
import { createLaunchPlan } from '../src/sessions/launch-plan.ts';
import { bugChecksSchema } from '../src/tester/tools/bug-check-schema.ts';
import { compactSnapshot } from '../src/tester/tools/compact-snapshot.ts';
import type { Finding, HarnessId, LaunchInput, SessionSummary } from '@probe/contract';

test('private scope, metadata exclusions and URL identity', async () => {
  for (const host of ['127.0.0.1', '[::1]', '[::ffff:192.168.1.1]', '172.31.2.1', '10.0.0.1', '[fd12::1]'])
    await assertUrlInScope('http://' + host, true);
  for (const host of ['[fe80::1]', '169.254.169.254', '[::ffff:169.254.169.254]', '[fd00:ec2::254]', '100.100.100.200'])
    await assert.rejects(assertUrlInScope('http://' + host, false));
  await assert.rejects(assertUrlInScope('https://1.1.1.1', true), /Local addresses/);
  await assert.rejects(assertUrlInScope('http://localhost:99', true, 'http://localhost:98'));
  await assert.rejects(assertUrlInScope('file:///tmp/x', false));
  assert.equal(routeKey('/orders/2395?debug=1'), '/orders/:id');
  assert.equal(isForbiddenDestructiveControl('Delete account', 'buy tickets'), true);
  assert.equal(isForbiddenDestructiveControl('Delete account', 'delete test account'), false);
});
test('masking Luhn, password, headers and processor examples', () => {
  const mask = new SecretMask();
  mask.secretValues.add('phrase');
  mask.secretValues.add('secret phrase');
  const s = mask.maskText(
    'secret%20phrase\nPassword: secret phrase\nCookie: id=345\nAuthorization: Bearer abc\n4012 8888 8888 1881\n4242 4242 4242 4242',
  );
  assert.doesNotMatch(s, /secret|phrase|345|abc|4012/);
  assert.match(s, /4242/);
});
test('passwords in sentences the user wrote', () => {
  const stored: Record<string, string> = {
    'Log in as qa@example.com with password hunter2 and test orders':
      'Log in as qa@example.com with password [masked] and test orders',
    'Log in with password: hunter2 and delete the draft': 'Log in with password: [masked] and delete the draft',
    'Log in with password: [hunter2] and test': 'Log in with password: [masked] and test',
    'Sign in (password: hunter2) then test checkout': 'Sign in (password: [masked]) then test checkout',
    'password: correct horse battery, then test': 'password: [masked], then test',
    '{"password": "hunter2", "page": 1}': '{"password": [masked], "page": 1}',
    'The password is swordfish-hunter2, then test': 'The password is [masked], then test',
    'The password is correct-horse-battery': 'The password is [masked]',
    'The password is strong!123': 'The password is [masked]',
    'The password is set to hunter2': 'The password is set to [masked]',
    'The password is set to "correct horse"': 'The password is set to [masked]',
    'password "my hunter2 phrase" works': 'password [masked] works',
    'password - hunter2': 'password - [masked]',
    'pwd=hunter2!x': 'pwd=[masked]',
    'PIN 4711.': 'PIN [masked].',
    'Use qa@example.com / hunter2 to sign in': 'Use qa@example.com / [masked] to sign in',
    'Use qa@example.com / password hunter2': 'Use qa@example.com / password [masked]',
    'qa@example.com: password: hunter2': 'qa@example.com: password: [masked]',
    'qa@example.com / "correct horse"': 'qa@example.com / [masked]',
    'qa@example.com:hunter2': 'qa@example.com:[masked]',
  };
  for (const [text, expected] of Object.entries(stored)) assert.equal(maskUserText(text), expected);

  for (const text of [
    'Test the password reset and check that the password is required.',
    'Check that the error says password is "required"',
    'The password is set to "required"',
    'Pass 2 adults, pass the search, pin a note and book as qa@example.com, then look it up',
    'Pin "Important" to the top and pass "delete" to the search box',
    'As qa@example.com: delete the draft order',
    'Test login with qa@example.com / test@example.com',
    'Email: qa@example.com\n/orders and check items',
    'Check https://user@example.com/profile',
  ])
    assert.equal(maskUserText(text), text);
});
test('masking user text stays fast on long input', () => {
  const start = performance.now();
  for (const part of ['a', 'a,', 'pass ', 'password: a ', 'a@b', 'a@b:', '.', '"', 'password "'])
    maskUserText(part.repeat(30_000) + '@' + 'b'.repeat(30_000));
  assert.ok(performance.now() - start < 2000);
});
test('typed secrets are masked as whole words', () => {
  assert.equal(maskTypedSecrets('Use sword$fish, a test', ['sword$fish', 'a', ' ']), 'Use [masked], [masked] test');
  assert.equal(maskTypedSecrets('Use [admin, secret]', ['secret']), 'Use [admin, [masked]]');
  assert.equal(maskTypedSecrets('qa, correct horse', ['horse', 'correct horse']), 'qa, [masked]');
  assert.equal(maskTypedSecrets('cafe\u0301 cafe', ['cafe']), 'cafe\u0301 [masked]');
  assert.equal(maskTypedSecrets('qa [masked]', ['masked']), 'qa [masked]');
});
test('billing and provider restrictions', () => {
  const describe = (harness: HarnessId, providerId: string, authMethod?: string) =>
    describeModel({ harness, providerId, modelId: 'm', label: 'm', vision: true, authMethod });
  assert.equal(describe('pi', 'anthropic', 'oauth').policy, 'blocked');
  assert.equal(describe('pi', 'zai-coding-plan', 'key').policy, 'blocked');
  assert.equal(describe('opencode', 'zai-coding-plan', 'key').policy, 'caution');
  assert.equal(describe('pi', 'openai', 'key').billing, 'api');
  assert.equal(describe('pi', 'openai').billing, 'unknown');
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
  const p = createLaunchPlan(input, 'http://localhost');
  assert.deepEqual(
    p.testers.map((t) => t.viewport),
    ['desktop', 'phone', 'desktop', 'tablet', 'phone', 'tablet'],
  );
  assert.deepEqual(
    p.testers.map((t) => t.name),
    ['Wren', 'Otis', 'Juno', 'Pike', 'Sol', 'Mara'],
  );
  assert.match(p.command, /--model 'pi:fake\/script'/);
  assert.ok(createLaunchPlan({ ...input, viewports: ['phone'] }, '').testers.every((t) => t.w === 390));
});
test('checks, compact controls, duplicate reports and export escaping', () => {
  assert.throws(() => bugChecksSchema.parse([]));
  assert.throws(() => bugChecksSchema.parse([{ type: 'elementText', target: { role: 'button' } }]));
  const snap = compactSnapshot('abc\n'.repeat(2000) + '- button "Go" [ref=f2e2]');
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
  assert.ok(isDuplicate(f, { title: 'different', path: '/y' }, [{ type: 'blankPage' }]));
  assert.ok(isDuplicate(f, { title: 'Unexpected blank page appears', path: '/x' }, [{ type: 'horizontalOverflow' }]));
  assert.ok(!isDuplicate(f, { title: 'Another', path: '/x' }, [{ type: 'horizontalOverflow' }]));
  const session = () => ({ targetUrl: 'http://localhost' }) as SessionSummary;
  assert.equal(JSON.parse(exportFindings([f], 'JSON', session))[0].status, 'Verified');
  assert.match(exportFindings([f], 'Markdown', session), /probe:\/\/s\?t=1/);
  assert.doesNotMatch(exportFindings([f], 'Playwright stub', session), /\nthrow/);
});
