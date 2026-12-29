import { launchBrowser } from '../../packages/engine/src/browser/launch-browser.ts';
import type { EngineOptions } from '../../packages/engine/src/engine/start-engine.ts';
import { createScriptedHarness } from '../../packages/engine/src/testing/scripted-harness.ts';
import { SAMPLE_ORIGIN, startSampleSite } from './sample-site.ts';
import { testSampleSite } from './scripted-testers.ts';

/** What replaces the parts of the engine that would reach the user's accounts, Keychain, screen or network. */
export async function copyEngineOptions(key: Buffer): Promise<Omit<EngineOptions, 'dataDir'>> {
  const site = await startSampleSite();
  answerOnlySampleSite(site.url);
  return {
    harnesses: [createScriptedHarness(testSampleSite, 'local', () => {})],
    // Everything goes to the sample site: Chromium would leave local addresses out.
    launchBrowser: () => launchBrowser({ proxy: { server: site.proxyUrl, bypass: '<-loopback>' } }),
    signIn: {
      readKey: async () => key,
      openVisibleBrowser: async () => {
        throw Error('A sign-in window cannot be opened in this copy of Probe.');
      },
    },
  };
}

/** The engine asks whether an app responds, and the scripted testers call its tools. Nothing else is there. */
function answerOnlySampleSite(siteUrl: string) {
  const { fetch } = globalThis;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === '127.0.0.1' && url.pathname.startsWith('/mcp/')) return fetch(input, init);
    if (url.origin !== SAMPLE_ORIGIN) throw TypeError('fetch failed');
    return fetch(siteUrl + url.pathname + url.search, init);
  };
}
