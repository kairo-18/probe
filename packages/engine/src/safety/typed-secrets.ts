import type { Locator as PageElement } from 'playwright-core';
import { isSecretCardNumber } from './card-numbers.ts';
import type { SecretMask } from './secret-mask.ts';

/** From here on the mask hides the value, when the field is for passwords or the value is a card number. */
export async function learnTypedSecret(mask: SecretMask, element: PageElement, value: string) {
  const isPasswordField = await element.evaluate((node) => {
    // Typing into a label fills its field.
    const field = node instanceof HTMLLabelElement ? node.control : node;
    return !!field?.matches('input[type=password]');
  });
  if (isPasswordField || isSecretCardNumber(value)) mask.addSecret(value);
}
