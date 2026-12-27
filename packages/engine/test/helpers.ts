import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { VisibleBrowser } from '../src/browser/visible-browser.ts';
import type { LaunchInput } from '@probe/contract';
import { createScriptedHarness, SCRIPTED_MODEL_REF } from '../src/testing/scripted-harness.ts';
import { startEngine } from '../src/engine/start-engine.ts';
// @ts-expect-error JS fixture
import { startSkerry } from '../../../fixtures/skerry/server.mjs';
export { startSkerry };

export async function setup(t: TestContext, ...args: Parameters<typeof createScriptedHarness>) {
  const app = await startSkerry({ port: 0 });
  const dataDir = mkdtempSync(join(tmpdir(), 'probe-test-'));
  let signInBrowser: VisibleBrowser | undefined;
  const engine = await startEngine({
    dataDir,
    harnesses: [createScriptedHarness(...args)],
    // Without a visible window, and without the Keychain of whoever runs the tests.
    signIn: {
      readKey: async () => Buffer.alloc(32, 7),
      openVisibleBrowser: async (url, signal) =>
        (signInBrowser = await VisibleBrowser.open(url, signal, ['--headless=new'])),
    },
  });
  t.after(async () => {
    await engine.close();
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const input: LaunchInput = {
    target: { mode: 'url', url: app.url },
    testers: 1,
    budgetUsd: 1,
    maxTokens: null,
    maxMinutes: 5,
    modelRef: SCRIPTED_MODEL_REF,
    strategies: ['functional'],
    viewports: ['desktop'],
    instructions: 'Test the app',
  };
  async function done(id: string) {
    for (let i = 0; i < 600; i++) {
      const d = await engine.rpc('session.get', { id });
      if (d.endedAt && !d.findings.some((f) => f.verification === 'Verifying')) return d;
      await sleep(100);
    }
    throw Error('Timed out');
  }
  /** The page in the sign-in window, for a test to act as the user. */
  const signInPage = async () => (await signInBrowser!.connect()).contexts()[0]!.pages()[0]!;
  return { ...engine, dataDir, input, done, signInPage };
}
