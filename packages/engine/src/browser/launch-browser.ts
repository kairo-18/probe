import { chromium } from 'playwright-core';

/** Starts Playwright's Chromium, or the installed Chrome when Chromium was never downloaded. */
export async function launchBrowser() {
  const options = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };
  return chromium.launch(options).catch(() => chromium.launch({ ...options, channel: 'chrome' }));
}
