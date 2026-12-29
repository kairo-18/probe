// Reads the XML that apkanalyzer prints. Strict on purpose: text it does not understand is an error, never a guess.
// apkanalyzer does not escape attribute values, so a quote inside one ends here as malformed.
export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
}

/** Allowed once, as the very first characters. */
const DECLARATION = /^<\?xml\s[^>]*\?>/;
const DOUBLE_QUOTED = {
  tag: /\s*<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>\s*/y,
  attribute: /([\w:.-]+)\s*=\s*"([^"]*)"/g,
};
/** `uiautomator` writes a value that holds double quotes between single ones. */
const EITHER_QUOTED = {
  tag: /\s*<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>\s*/y,
  attribute: /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
};

export function parseXml(text: string, { allowsSingleQuotes } = { allowsSingleQuotes: false }): XmlElement {
  const { tag: tagPattern, attribute } = allowsSingleQuotes ? EITHER_QUOTED : DOUBLE_QUOTED;
  const document: XmlElement = { name: '', attributes: {}, children: [] };
  const open = [document];
  tagPattern.lastIndex = DECLARATION.exec(text)?.[0].length ?? 0;
  while (tagPattern.lastIndex < text.length) {
    const tag = tagPattern.exec(text);
    if (!tag) throw Error('Malformed XML');
    const [, closing, name = '', attributes = '', selfClosing] = tag;
    if (closing) {
      if (attributes || selfClosing) throw Error('Malformed closing tag');
      if (open.length === 1 || open.pop()?.name !== name) throw Error('Unbalanced XML');
      continue;
    }
    const element: XmlElement = { name, attributes: readAttributes(attributes, attribute), children: [] };
    open.at(-1)?.children.push(element);
    if (!selfClosing) open.push(element);
  }
  const [root, ...others] = document.children;
  if (!root || others.length > 0 || open.length !== 1) throw Error('Incomplete XML');
  return root;
}

function readAttributes(text: string, pattern: RegExp) {
  const attributes: Record<string, string> = Object.create(null);
  for (const [, name = '', double, single = ''] of text.matchAll(pattern)) {
    if (name in attributes) throw Error('Repeated attribute');
    attributes[name] = double ?? single;
  }
  return attributes;
}
