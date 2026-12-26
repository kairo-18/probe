const MAX_LENGTH = 5000;

const CONTROL_ROLES = /button|textbox|checkbox|combobox|link |radio |spinbutton|listbox|slider|switch |menuitem|tab "/;
/** Also usable, though not a control by role: canvas nodes, list options, anything with a hand cursor, and cells that hold only an icon. */
const USABLE_ELEMENTS = /^- '?(?:group|option|treeitem|gridcell)\b|\(clickable\)|^- cell "(?:[^\p{L}\p{N}"]{1,3}|x)"/iu;
const UNNAMED_CONTAINER = /^- (generic|navigation|banner|main)( \[ref=(?:f\d+)?e\d+\])?:?$/;

/**
 * Shortens an accessibility snapshot for the model: only usable elements keep their ref.
 * With a previous snapshot, returns only what changed, unless that is most of the page.
 */
export function compactSnapshot(snapshot: string, previousSnapshot = '') {
  const lines = simplifyLines(snapshot);
  const previousLines = new Set(simplifyLines(previousSnapshot));
  const changedLines = lines.filter((line) => !previousLines.has(line));
  const showsOnlyChanges = previousSnapshot && changedLines.length < lines.length / 2;
  return truncate(showsOnlyChanges ? ['Changes:', ...changedLines] : lines);
}

function simplifyLines(snapshot: string) {
  return snapshot
    .split('\n')
    .map((line) => markClickable(line.trim()))
    .filter((line) => line && !UNNAMED_CONTAINER.test(line))
    .map((line) => (isUsable(line) ? line : line.replace(/ \[ref=(?:f\d+)?e\d+\]/, '')));
}

/** A hand cursor says nothing new about a button, but it does about a plain element. */
function markClickable(line: string) {
  return CONTROL_ROLES.test(line)
    ? line.replace(' [cursor=pointer]', '')
    : line.replace('[cursor=pointer]', '(clickable)');
}

function isUsable(line: string) {
  return CONTROL_ROLES.test(line) || (USABLE_ELEMENTS.test(line) && line.includes('[ref='));
}

/** Controls come first when not everything fits: without their refs the tester cannot act. */
function truncate(lines: string[]) {
  const text = lines.join('\n');
  if (text.length <= MAX_LENGTH) return text;
  const controls = lines.filter(isUsable);
  const content = lines.filter((line) => !isUsable(line));
  return [...controls, ...content].join('\n').slice(0, MAX_LENGTH - 50) + '\n[truncated]';
}
