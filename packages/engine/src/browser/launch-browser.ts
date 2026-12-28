import { chromium, type LaunchOptions } from 'playwright-core';

const OPTIONS = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };

/** Starts Playwright's Chromium, or the installed Chrome when Chromium was never downloaded. */
export async function launchBrowser(more: Pick<LaunchOptions, 'proxy'> = {}) {
  const options = { ...OPTIONS, ...more };
  return chromium.launch(options).catch(() => chromium.launch({ ...options, channel: 'chrome' }));
}
