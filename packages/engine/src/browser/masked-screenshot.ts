import type { Locator as PageElement } from 'playwright-core';
import type { BrowserTab } from './browser-tab.ts';
import { CARD_NUMBER_CANDIDATE, isSecretCardNumber } from '../safety/card-numbers.ts';

/** Captures a JPEG screenshot of a browser tab with passwords, card numbers and known secret tokens painted over. */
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
