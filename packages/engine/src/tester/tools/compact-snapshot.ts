const MAX_LENGTH = 5000;
/** Enough to see what a list is about. A tester can choose one that is not shown by its name. */
const MAX_PLAIN_OPTIONS = 12;

const CONTROL_ROLES =
  /^- '?(?:button|textbox|checkbox|combobox|link|radio|spinbutton|listbox|slider|switch|menuitem|tab)(?: |"|\[|:|$)/;
/** Also usable, though not a control by role: canvas nodes, list options, anything with a hand cursor, and cells that hold only an icon. */
const USABLE_ELEMENTS = /^- '?(?:group|option|treeitem|gridcell)\b|\(clickable\)|^- cell "(?:[^\p{L}\p{N}"]{1,3}|x)"/iu;
const UNNAMED_CONTAINER =
  /^- (generic|navigation|banner|main|list|listitem|menuitem|paragraph|contentinfo|text)( \[ref=(?:f\d+)?e\d+\])?:?$/;
/** Lines, icons from icon fonts, and punctuation between links. */
const DECORATION = /^- separator\b|^- (?:generic|text)\b[^:"]*: "?[\uE000-\uF8FF\s.,;|«»·•]+"?$/;
const PURE_DECORATION = /^- separator\b|^- (?:generic|text)\b[^:"]*: "?[\uE000-\uF8FF\s]+"?$/;
/** Text without a meaning of its own, unlike a heading, an alert or a status. */
const PLAIN_TEXT = /^- (?:generic|text|strong|paragraph|label|\/placeholder)\b(?: \[[^\]]*\])*: (.+)$/;
const ADDRESS = /^- \/url: "?(.*?)"?$/;
const HEADING = /^- '?heading "/;
const PLAIN_OPTION = /^- '?option (?!.*\[ref=)/;

/** One line of the snapshot, without its indentation. */
interface SnapshotLine {
  text: string;
  depth: number;
}

/**
 * Shortens an accessibility snapshot for the model: only usable elements keep their ref, and nothing is said twice.
 * With a previous snapshot, returns only what changed, unless that is most of the page.
 * `keepsPunctuation` is for desktop apps: there a lone comma is more likely a key than something between links.
 */
export function compactSnapshot(snapshot: string, previousSnapshot = '', keepsPunctuation = false) {
  const lines = simplifyLines(snapshot, keepsPunctuation);
  const previousLines = new Set(simplifyLines(previousSnapshot, keepsPunctuation));
  const changedLines = lines.filter((line) => !previousLines.has(line));
  const showsOnlyChanges = previousSnapshot && changedLines.length < lines.length / 2;
  return truncate(showsOnlyChanges ? ['Changes:', ...changedLines] : lines);
}

function simplifyLines(snapshot: string, keepsPunctuation: boolean) {
  const decoration = keepsPunctuation ? PURE_DECORATION : DECORATION;
  const lines = snapshot
    .split('\n')
    .map((line) => ({ text: markClickable(line.trim()), depth: line.length - line.trimStart().length }));
  // Containers go last: until then they show where the content of a control ends.
  const meaningfulLines = dropRepeatedText(joinAddresses(lines)).filter(
    ({ text }) => text && !UNNAMED_CONTAINER.test(text) && !decoration.test(text),
  );
  return shortenOptionLists(meaningfulLines).map(({ text }) =>
    isUsable(text) ? text : text.replace(/ \[ref=(?:f\d+)?e\d+\]/, ''),
  );
}

/** A hand cursor says nothing new about a button, but it does about a plain element. */
function markClickable(line: string) {
  return CONTROL_ROLES.test(line)
    ? line.replace(' [cursor=pointer]', '')
    : line.replace('[cursor=pointer]', '(clickable)');
}

/** Puts the address of a link on the line of the link. */
function joinAddresses(lines: SnapshotLine[]) {
  const joined: SnapshotLine[] = [];
  for (const line of lines) {
    const address = ADDRESS.exec(line.text)?.[1];
    const previous = joined.at(-1);
    if (address === undefined || !previous || !/^- '?link /.test(previous.text)) joined.push(line);
    else if (address)
      joined[joined.length - 1] = { ...previous, text: previous.text.replace(/:$/, '') + ' ' + address };
  }
  return joined;
}

/** Leaves out plain text that is the name of a control, or that the control or heading around it says already. */
function dropRepeatedText(lines: SnapshotLine[]) {
  const controlNames = new Set(lines.filter(({ text }) => CONTROL_ROLES.test(text)).map(({ text }) => nameOf(text)));
  /** Per control: two lists can offer the same options, and each has its own selected one. */
  let seenInside = new Set<string>();
  let around: { name: string; depth: number } | null = null;
  return lines.filter(({ text, depth }) => {
    if (around && depth <= around.depth) around = null;
    const name = nameOf(text);
    if (!around && name && (isUsable(text) || HEADING.test(text))) {
      around = { name, depth };
      seenInside = new Set();
    } else if (around && !isUsable(text)) {
      const ownText = name || unquote(/: (.+)$/.exec(text)?.[1] ?? '');
      const isRepeated = around.name.includes(ownText) || seenInside.has(ownText);
      seenInside.add(ownText);
      return !isRepeated;
    }
    const plainText = PLAIN_TEXT.exec(text)?.[1];
    return !plainText || !controlNames.has(unquote(plainText));
  });
}

/** Native lists can have hundreds of options, such as all countries. */
function shortenOptionLists(lines: SnapshotLine[]) {
  const shortened: SnapshotLine[] = [];
  let optionCount = 0;
  let hiddenCount = 0;
  const closeList = (depth: number) => {
    if (hiddenCount) shortened.push({ text: `- (${hiddenCount} more options)`, depth });
    optionCount = 0;
    hiddenCount = 0;
  };
  for (const line of lines) {
    if (!PLAIN_OPTION.test(line.text)) closeList(line.depth);
    else if (++optionCount > MAX_PLAIN_OPTIONS && !line.text.includes('[selected]')) {
      hiddenCount++;
      continue;
    }
    shortened.push(line);
  }
  closeList(0);
  return shortened;
}

/** The quoted name of an element, or ''. */
function nameOf(line: string) {
  return /"((?:[^"\\]|\\.)*)"/.exec(line)?.[1] ?? '';
}

function unquote(text: string) {
  return text.replace(/^"(.*)"$/, '$1');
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
