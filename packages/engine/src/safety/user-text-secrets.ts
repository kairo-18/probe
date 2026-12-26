import { maskHeadersAndCards } from './secret-mask.ts';

const MASKED = '[masked]';
const KEYWORD = String.raw`\b(?:password|passwd|passphrase|passcode|pwd|otp|pass|pin)`;
/** Without "pass" and "pin", which are also verbs: 'Pin "Important" to the top'. */
const NOUN = String.raw`\b(?:password|passwd|passphrase|passcode|pwd|otp)`;
const ASSIGNED = String.raw`["']?[ \t]*(?:[:=]|->)[ \t]*`;
/** A word without the punctuation that ends a phrase. */
const VALUE = String.raw`\S*[^\s.,;)]`;
const QUOTED_VALUE = String.raw`(?:"[^"\n]+"|'[^'\n]+'|“[^”\n]+”|‘[^’\n]+’|\x60[^\x60\n]+\x60)`;
const LOOKS_SECRET = String.raw`(?=\S*[\d!@#$%^&*])(?=\S{4})`;
/** The rest of a passphrase: "password: correct horse and test" ends before "and". */
const MORE_WORDS = String.raw`(?:[ \t]+(?!(?:and|then|to|on|for|in|at|or|but|before|after)\b)${VALUE})*`;
/** "password is required" describes the app, it does not give a password. */
const DESCRIPTION = String.raw`(?:required|optional|empty|missing|wrong|incorrect|invalid|valid|correct|weak|strong|too|not|never|always|shown|visible|hidden|masked|reset|set|saved|stored|accepted|rejected|expired|longer|shorter|a|an|the)`;
const NOT_DESCRIPTION = String.raw`(?!["'“‘\x60]?${DESCRIPTION}[.,;!?)"'”’\x60]*(?:\s|$))`;
const EMAIL = String.raw`(?<![^\s,;("'<\[{])[^\s/:|@,;("'<\[{]+@[^\s/:|@,;]+`;
const NOT_ANOTHER_FIELD = String.raw`(?!${KEYWORD}\b|[\w.+-]+@[\w-]+\.[a-z]{2,}[.,;)]*(?:\s|$)|\[masked\])`;

/** Tried in this order: a pattern must not hide the keyword that a later one needs. */
const PASSWORD_PHRASES = [
  String.raw`(${KEYWORD}${ASSIGNED})${QUOTED_VALUE}`,
  String.raw`(${NOUN}[ \t]+(?:is[ \t]+(?:set[ \t]+to[ \t]+)?|of[ \t]+)?)(?!["'“‘\x60]${DESCRIPTION}["'”’\x60])${QUOTED_VALUE}`,
  String.raw`(${KEYWORD}${ASSIGNED})(?!["'“‘\x60]|\[masked\])${VALUE}${MORE_WORDS}`,
  String.raw`(${NOUN}[ \t]+is[ \t]+(?:set[ \t]+to[ \t]+)?)${NOT_DESCRIPTION}${VALUE}`,
  // Without a clear link word, only a value that looks like a password: "password hunter2", not "password reset".
  String.raw`(${KEYWORD}[ \t]+(?:(?:is|of|to|-|–)[ \t]+)?)${LOOKS_SECRET}${VALUE}`,
  String.raw`(${EMAIL}[ \t]*[/|][ \t]*)${NOT_ANOTHER_FIELD}(?:${QUOTED_VALUE}|${VALUE})`,
  String.raw`(${EMAIL}:)${NOT_ANOTHER_FIELD}(?:${QUOTED_VALUE}|${VALUE})`,
  String.raw`(${EMAIL}:[ \t]+)${NOT_ANOTHER_FIELD}(?:${QUOTED_VALUE}|${LOOKS_SECRET}${VALUE})`,
].map((pattern) => new RegExp(pattern, 'gi'));

/**
 * Masks text that the user wrote, before it is stored. People write passwords into sentences, which `SecretMask` does
 * not look for: on page text these patterns would hide too much from the tester.
 */
export function maskUserText(text: string) {
  const masked = PASSWORD_PHRASES.reduce((current, pattern) => current.replace(pattern, `$1${MASKED}`), text);
  return maskHeadersAndCards(masked);
}

/** Masks values that a tester typed as secrets. Whole words only: a wrong password may be as short as "a". */
export function maskTypedSecrets(text: string, secretValues: Iterable<string>) {
  const secrets = [...secretValues].filter((secret) => secret.trim());
  if (!secrets.length) return text;
  const longestFirst = secrets.toSorted((first, second) => second.length - first.length);
  const anySecret = longestFirst.map((secret) => RegExp.escape(secret)).join('|');
  // An existing "[masked]" matches first and stays as it is.
  const pattern = String.raw`\[masked\]|(?<![\p{L}\p{N}\p{M}])(?:${anySecret})(?![\p{L}\p{N}\p{M}])`;
  return text.replace(new RegExp(pattern, 'gu'), MASKED);
}
