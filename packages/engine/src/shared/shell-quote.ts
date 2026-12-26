/** Wraps a value in single quotes so that a POSIX shell reads it as one literal argument. */
export function shellQuote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}
