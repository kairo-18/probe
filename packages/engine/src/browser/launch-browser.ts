import { chromium } from 'playwright-core';

const OPTIONS = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };

/** Starts Playwright's Chromium, or the installed Chrome when Chromium was never downloaded. */
export async function launchBrowser() {
  return chromium.launch(OPTIONS).catch(() => chromium.launch({ ...OPTIONS, channel: 'chrome' }));
}

/** A window for the user: the installed Chrome looks familiar. It opens with a new, empty profile. */
export async function launchVisibleBrowser() {
  const options = { ...OPTIONS, headless: false };
  return chromium.launch({ ...options, channel: 'chrome' }).catch(() => chromium.launch(options));
}
