// Strict shapes for evidence. A row may hold numbers, digests and words from fixed lists, and no other field: free text
// from an app, a path or a secret has no place to go.
export type Shape<T> = (value: unknown) => value is T;
export type TypeOf<Checked> = Checked extends Shape<infer T> ? T : never;
type Fields = Record<string, Shape<unknown>>;

const MAX_COUNT = 1e9;

export const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= MAX_COUNT;
export const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COUNT;
export const isFlag = (value: unknown): value is boolean => typeof value === 'boolean';
export const isDigest = (value: unknown): value is string => matches(value, /^[\da-f]{64}$/);
export const isRevision = (value: unknown): value is string => matches(value, /^[\da-f]{40}$/);
export const isLabel = (value: unknown): value is string => matches(value, /^[a-z\d][a-z\d-]{0,79}$/);
/** Whole ISO times only, because `Date.parse` accepts free text. */
export const isTime = (value: unknown): value is string =>
  matches(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) && !Number.isNaN(Date.parse(value));

export function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

export function oneOf<const T extends string>(...words: T[]): Shape<T> {
  return (value): value is T => words.some((word) => word === value);
}

export function orNull<T>(isValue: Shape<T>): Shape<T | null> {
  return (value): value is T | null => value === null || isValue(value);
}

export function listOf<T>(isItem: Shape<T>, maxLength: number): Shape<T[]> {
  return (value): value is T[] => Array.isArray(value) && value.length <= maxLength && value.every(isItem);
}

/** Every field has to be there, and nothing else. */
export function shape<Checked extends Fields>(fields: Checked): Shape<{ [K in keyof Checked]: TypeOf<Checked[K]> }> {
  return (value): value is { [K in keyof Checked]: TypeOf<Checked[K]> } => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return (
      Object.keys(record).every((key) => Object.hasOwn(fields, key)) &&
      Object.entries(fields).every(([key, isField]) => Object.hasOwn(record, key) && isField(record[key]))
    );
  };
}

export function eitherOf<First, Second>(isFirst: Shape<First>, isSecond: Shape<Second>): Shape<First | Second> {
  return (value): value is First | Second => isFirst(value) || isSecond(value);
}
