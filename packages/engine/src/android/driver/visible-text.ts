// Text from the app, before it leaves the worker. The same input always gives the same output, so a replay can still
// compare it exactly.
const MAX_LENGTH = 500;
const PRIVATE: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]'],
  [/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, '[token]'],
  // Card and account numbers, also in groups.
  [/\b\d(?:[ -]?\d){11,}\b/g, '[number]'],
  [/\b(?=\w*\d)(?=\w*[A-Za-z])\w{32,}\b/g, '[token]'],
];

export function cleanText(text: string) {
  // Control, direction and other invisible characters could make text look like something else.
  let cleaned = text.replaceAll(/\s+/g, ' ').replaceAll(/\p{C}/gu, '').trim();
  for (const [pattern, label] of PRIVATE) cleaned = cleaned.replaceAll(pattern, label);
  return cleaned.length > MAX_LENGTH ? `${cleaned.slice(0, MAX_LENGTH)}…` : cleaned;
}
