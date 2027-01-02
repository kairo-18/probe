import type { Locator as PageElement } from 'playwright-core';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionSummary, Tester } from '@probe/contract';
import type { BrowserTab } from '../browser/browser-tab.ts';
import { CARD_NUMBER_CANDIDATE, isSecretCardNumber } from '../safety/card-numbers.ts';
import type { Store } from '../storage/store.ts';
import { createFrameWriter } from './frame-writer.ts';

const LIVE_FRAME_INTERVAL_MS = 450;

export interface ScreenRecorderOptions {
  session: SessionSummary;
  tester: Tester;
  tab: BrowserTab;
  store: Store;
  recordVideo: boolean;
  publishFrame: (testerId: string, jpeg: Buffer) => void;
  /** False while a step runs or the tester is paused: steps take their own screenshot. */
  mayCaptureLive: () => boolean;
  isStopped: () => boolean;
}

/** Takes the pictures behind the live view, the replay and each step. */
export class ScreenRecorder {
  private readonly options: ScreenRecorderOptions;
  private timer?: NodeJS.Timeout;
  private isCapturingLive = false;
  private readonly publishAndRecord: (jpeg: Buffer) => void;

  constructor(options: ScreenRecorderOptions) {
    this.options = options;
    this.publishAndRecord = createFrameWriter(options);
  }

  startLiveCapture() {
    this.timer = setInterval(() => {
      if (this.isCapturingLive || !this.options.mayCaptureLive()) return;
      this.isCapturingLive = true;
      void this.captureLiveFrame()
        .catch(() => {})
        .finally(() => {
          this.isCapturingLive = false;
        });
    }, LIVE_FRAME_INTERVAL_MS);
  }

  stopLiveCapture() {
    clearInterval(this.timer);
  }

  /** Saves the screenshot of a step and returns its file name, or null when it could not be taken. */
  async captureStep(stepNumber: number) {
    const capture = () => this.captureStepOnce(stepNumber);
    return capture()
      .catch(capture)
      .catch(() => null);
  }

  private async captureStepOnce(stepNumber: number) {
    const jpeg = await takeMaskedScreenshot(this.options.tab);
    if (this.options.isStopped()) return null;
    this.publishAndRecord(jpeg);
    const { store, session, tester } = this.options;
    const fileName = `${tester.id}-${stepNumber}.jpg`;
    writeFileSync(join(store.sessionFolder(session.id), fileName), jpeg);
    return fileName;
  }

  private async captureLiveFrame() {
    const jpeg = await takeMaskedScreenshot(this.options.tab);
    if (this.options.isStopped() || !this.options.mayCaptureLive()) return;
    this.publishAndRecord(jpeg);
  }
}

export async function takeMaskedScreenshot(tab: BrowserTab) {
  const secrets = await findSecretsOnPage(tab);
  return tab.page.screenshot({ type: 'jpeg', quality: 65, mask: secrets, maskColor: '#333', timeout: 1600 });
}

/** Elements that show a secret: they are painted over in the screenshot. */
async function findSecretsOnPage({ page, mask }: BrowserTab): Promise<PageElement[]> {
  if (!mask.enabled) return [];
  const fields = page.locator('input:not([type=password]),textarea,[contenteditable=""],[contenteditable="true"]');
  const fieldValues = await fields.evaluateAll((nodes) =>
    nodes.map((node) => ('value' in node ? (node as HTMLInputElement).value : (node.textContent ?? ''))),
  );
  const pageText = await page.locator('body').innerText({ timeout: 500 });

  const typedSecrets = [...mask.secretValues].filter(Boolean);
  const containsSecret = (value: string) =>
    (value.match(CARD_NUMBER_CANDIDATE) ?? []).some(isSecretCardNumber) ||
    typedSecrets.some((secret) => value.includes(secret));
  const secretFields = fieldValues.flatMap((value, index) => (containsSecret(value) ? [fields.nth(index)] : []));
  const cardNumbers = (pageText.match(CARD_NUMBER_CANDIDATE) ?? []).filter(isSecretCardNumber);
  const textLocators = [...cardNumbers, ...typedSecrets].map((text) =>
    page.getByText(text, { exact: text.length < 4 }),
  );
  return [page.locator('input[type=password]'), ...secretFields, ...textLocators];
}
