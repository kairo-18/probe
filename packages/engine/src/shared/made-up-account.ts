import type { Tester } from '@probe/contract';

/** Makes the account that a tester signs up with unlike that of any other tester. */
export const accountIdOf = ({ id }: Tester) => id.slice(0, 8);

export const newAccountId = () => crypto.randomUUID().slice(0, 8);

/** Replaces the ID everywhere: in the name, the address, and what the page shows of them. */
export function renameAccount<Value>(value: Value, accountId: string, newId: string): Value {
  return JSON.parse(JSON.stringify(value).replaceAll(accountId, newId));
}
