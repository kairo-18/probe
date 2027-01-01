import assert from 'node:assert/strict';
import test from 'node:test';
import { APP_ORIGIN, matchesOrigin } from '../../electron/app-origin.ts';

test('packaged pages and IPC require the exact Probe scheme and host', () => {
  assert.ok(matchesOrigin(new URL('probe-app://app/assets/main.js'), APP_ORIGIN));
  for (const url of [
    'probe-app://other/',
    'probe-app://app:123/',
    'probe-app://user@app/',
    'file:///app',
    'other://app/',
  ])
    assert.equal(matchesOrigin(new URL(url), APP_ORIGIN), false, url);
});

test('development IPC requires the selected loopback origin', () => {
  const origin = 'http://localhost:5173';
  assert.ok(matchesOrigin(new URL(origin + '/index.html'), origin));
  assert.ok(!matchesOrigin(new URL('http://localhost:5174/'), origin));
  assert.ok(!matchesOrigin(new URL('probe-app://app/'), origin));
});
