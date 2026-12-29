/** Stands for the text that names the account of a saved user. */
export const HIDDEN_ACCOUNT = '[account]';

/** Of scripts that put spaces between words. In others, the next letter says nothing about where a word ends. */
const LETTER = String.raw`\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{M}`;

/** Apps show a name in capitals or over two lines, too. Part of a longer word is another word. */
function toPattern(accountText: string, [before, after]: [string, string]) {
  const words = accountText
    .trim()
    .split(/\s+/)
    .map((word) => RegExp.escape(word));
  return new RegExp(`(?<!${before})${words.join(String.raw`\s+`)}(?!${after})`, 'giu');
}

/** Strict: `ben.ana@example.test` is somebody else than `ana@example.test`. */
export function namesAccount(text: string, accountText: string) {
  const joined = String.raw`[${LETTER}_+\-]`;
  return toPattern(accountText, [`(?:${joined}|${joined}\\.)`, `(?:${joined}|[.@]${joined})`]).test(text);
}

/** Generous: hiding too much does no harm. */
export const hideAccount = (text: string, accountText: string) =>
  text.replaceAll(toPattern(accountText, [`[${LETTER}]`, `[${LETTER}]`]), HIDDEN_ACCOUNT);

export const mayNameAccount = (text: string, accountText: string) => hideAccount(text, accountText) !== text;
