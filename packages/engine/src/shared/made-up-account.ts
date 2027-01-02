import type { Tester } from '@probe/contract';

const SIGN_UP =
  /\b(?:sign(?:s|ing)?[ -]?up|regist(?:er|ers|ering|ration)|creat(?:e|es|ing) (?:\w+ ){0,3}accounts?|account flows?)\b/i;

/** Only an address offered by Probe for this tester may be renewed. */
export function accountIdOf(tester: Tester, instructions: string) {
  if (tester.signInAs || !SIGN_UP.test(instructions) || /[^\s@]+@[^\s@]+/.test(instructions)) return undefined;
  return 'probe' + tester.id.slice(0, 8);
}

export const newAccountId = () => crypto.randomUUID().slice(0, 8);

export function isGeneratedAddress(value: string, accountId: string) {
  return value.startsWith(accountId) && /^(?:\+[1-9]\d*)?@example\.com$/.test(value.slice(accountId.length));
}

/** Keep old findings' explicit IDs working. New markers only identify whole generated email addresses. */
export function renameAccount<Value>(value: Value, accountId: string, newId: string): Value {
  if (/^[a-f0-9]{8}$/.test(accountId)) return JSON.parse(JSON.stringify(value).replaceAll(accountId, newId));
  if (!/^probe[a-f0-9]{8}$/.test(accountId)) return value;
  const address = new RegExp('(?<![\\w.+@-])' + accountId + '(?=(?:\\+[1-9]\\d*)?@example\\.com(?![\\w.@-]))', 'g');
  return JSON.parse(
    JSON.stringify(value, (key, item) => {
      if (typeof item !== 'string') return item;
      if (key === 'value' && !isGeneratedAddress(item, accountId)) return item;
      if (['path', 'fromRoute', 'key'].includes(key)) return item;
      return item.replace(address, 'probe' + newId);
    }),
  );
}
