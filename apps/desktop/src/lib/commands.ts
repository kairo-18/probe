/** An entry of the command palette. */
export interface Command {
  id: string;
  name: string;
  /** Its shortcut, if it has one. */
  shortcut?: string;
  run: () => void;
}

/** Every word has to appear, in any order. */
export function findCommands(commands: readonly Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)));
}
