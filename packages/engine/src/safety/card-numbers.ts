/** Test cards that payment processors publish. They are not secrets, and testers are told to use them. */
const PUBLISHED_TEST_CARDS = new Set([
  '4242424242424242',
  '4111111111111111',
  '5555555555554444',
  '4000000000000002',
  '378282246310005',
]);

/** Digit runs long enough to be a card number, with optional spaces or dashes. */
export const CARD_NUMBER_CANDIDATE = /\b(?:\d[ -]?){12,18}\d\b/g;

export function isSecretCardNumber(text: string) {
  const digits = text.replace(/\D/g, '');
  if (PUBLISHED_TEST_CARDS.has(digits)) return false;
  return digits.length >= 13 && digits.length <= 19 && passesLuhnCheck(digits);
}

function passesLuhnCheck(digits: string) {
  const sum = digits
    .split('')
    .reverse()
    .reduce((total, digit, position) => {
      const isDoubled = position % 2 === 1;
      const value = Number(digit) * (isDoubled ? 2 : 1);
      return total + (value > 9 ? value - 9 : value);
    }, 0);
  return sum % 10 === 0;
}
