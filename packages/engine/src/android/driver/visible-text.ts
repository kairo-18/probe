// Text from the app, before it is shown or stored. The same input always gives the same output, so a replay can still
// compare it exactly.
import { maskUserText } from '../../safety/user-text-secrets.ts';

/** More than any screen shows. An app can send megabytes, and every reading goes through the patterns below. */
export const MAX_TEXT_LENGTH = 20_000;
/** Instead of all the words of a control. */
export const PRIVATE_TEXT = '[private text]';
/** Only from the start of a word, or a long one would be searched again from each of its letters. */
const EMAIL = /(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/gu;
const PRIVATE: [RegExp, string][] = [
  [EMAIL, '[email]'],
  [/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, '[token]'],
  [/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi, '[token]'],
  // Card and account numbers, also in groups.
  [/\b\d(?:[ -]*\d){11,}\b/g, '[number]'],
  [/\b(?=\w*\d)(?=\w*[A-Za-z])\w{32,}\b/g, '[token]'],
];

export function cleanText(text: string) {
  let cleaned = normalize(text);
  for (const [pattern, label] of PRIVATE) cleaned = cleaned.replaceAll(pattern, label);
  return cleaned;
}

/**
 * Control, direction and other invisible characters could make text look like something else. Icons are among them, and
 * leave two spaces behind. A second time changes nothing, so any other change means that something private was there.
 */
export const normalize = (text: string) =>
  text.normalize('NFC').replaceAll(/\s+/g, ' ').replaceAll(/\p{C}/gu, '').replaceAll(/ {2,}/g, ' ').trim();

/** Such as an address, a token or a long number, or what stands beside an address like its password. */
export const isPrivate = (text: string) =>
  readings(text).some((reading) => cleanText(reading) !== reading) || holdsCredentials(text);

/** Such as `ana@example.test / secret`. */
export const holdsCredentials = (text: string) => readings(text).some((reading) => maskUserText(reading) !== reading);

/** A password or a card. What stands around it can be a part of it too, so nobody can say what may be shown. */
export const holdsSecret = (text: string) =>
  readings(text)
    .map((reading) => reading.replaceAll(EMAIL, '[email]'))
    .some((reading) => maskUserText(reading) !== reading);

/** The end of a line can be a space, or stand in the middle of a word that did not fit. */
const readings = (text: string) => [...new Set([normalize(text), joinLines(text)])];

const joinLines = (text: string) =>
  normalize(
    text
      .split(/[\r\n]+/)
      .map((line) => line.trim())
      .join(''),
  );
