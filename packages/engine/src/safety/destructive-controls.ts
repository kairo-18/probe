const DESTRUCTIVE_VERBS = /\b(delete|erase|destroy|remove account|close account|cancel subscription|wipe)\b/i;

/** True when a control's name announces a destructive action that the user's instructions do not mention. */
export function isForbiddenDestructiveControl(controlName: string, instructions: string) {
  const verb = controlName.match(DESTRUCTIVE_VERBS)?.[0];
  return !!verb && !instructions.toLowerCase().includes(verb.toLowerCase());
}
