import { chromium } from 'playwright-core';

const OPTIONS = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };

/** Starts Playwright's Chromium, or the installed Chrome when Chromium was never downloaded. */
export async function launchBrowser() {
  return chromium.launch(OPTIONS).catch(() => chromium.launch({ ...OPTIONS, channel: 'chrome' }));
}
