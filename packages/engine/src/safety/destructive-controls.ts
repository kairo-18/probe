const DESTRUCTIVE_VERBS = /\b(delete|erase|destroy|remove account|close account|cancel subscription|wipe)\b/gi;
const NEGATION =
  /\b(?:do not|don['’]t|never|avoid|without|not to|must not|mustn['’]t|cannot|can['’]t)\s+(?:\w+\s+){0,2}$/i;

/** True when a control's name announces a destructive action that the user's instructions do not allow. */
export function isForbiddenDestructiveControl(controlName: string, instructions: string) {
  const verbs = [...controlName.matchAll(DESTRUCTIVE_VERBS)].map((match) => match[0].toLowerCase());
  if (!verbs.length) return false;
  return verbs.some((verb) => !isVerbAllowedInInstructions(verb, instructions));
}

function isVerbAllowedInInstructions(verb: string, instructions: string) {
  const pattern = new RegExp(`\\b${verb.replace(/\s+/g, '\\s+')}\\b`, 'gi');
  for (const match of instructions.matchAll(pattern)) {
    const before = instructions.slice(Math.max(0, (match.index ?? 0) - 40), match.index ?? 0);
    if (!NEGATION.test(before)) return true;
  }
  return false;
}
