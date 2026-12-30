const DESTRUCTIVE_VERBS = /\b(delete|erase|destroy|remove account|close account|cancel subscription|wipe)\b/gi;
const NEGATION =
  /\b(?:not|never|no|nor|neither|none|nothing|without|exclud\w*|other than|rather than|instead of|apart from|avoid\w*|except|cannot|unable|disabled|refrain|skip|stop|prevent\w*|forbid\w*|prohibit\w*|\w+n['’]t|(?:do|does|did|should|must|ca|wo)nt)\b/i;

/**
 * True when a control's name announces a destructive action that the user's instructions do not ask for. One
 * sentence with a "not" is enough to forbid it: a run can be repeated with clearer words, and what is deleted cannot.
 */
export function isForbiddenDestructiveControl(controlName: string, instructions: string) {
  const verbs = [...controlName.matchAll(DESTRUCTIVE_VERBS)].map((match) => match[0].toLowerCase());
  if (!verbs.length) return false;
  // The dots of "example.com" and "e.g." end no sentence.
  const sentences = instructions
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/\b(?:e\.g|i\.e|etc|vs|incl|approx)\./gi, '')
    .split(/[.;!?](?=\s|$)/);
  return verbs.some((verb) => isVerbForbidden(verb, sentences));
}

function isVerbForbidden(verb: string, sentences: string[]) {
  // "Deleting a task" asks for it. "Deleted tasks" are only something to look at.
  const asked = verb.includes(' ')
    ? verb.replaceAll(/\s+/g, '\\s+')
    : `${verb.replace(/e$/, '')}(?:${verb.endsWith('e') ? 'e|es' : '|s'}|ing)`;
  const mentions = sentences.filter((sentence) => new RegExp(`\\b${asked}\\b`, 'i').test(sentence));
  return !mentions.length || mentions.some((sentence) => NEGATION.test(sentence));
}
