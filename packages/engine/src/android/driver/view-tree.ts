// Reads the output of `uiautomator dump`. App text is untrusted: it is cleaned here and only ever returned as data.
import type { Box } from '@probe/contract';
import { type XmlElement, parseXml } from '../../../../../eval/android/manifest-xml.ts';
import type { AndroidNode } from '../device.ts';
import { ID_MARK } from './sign-in-signs.ts';
import { AsksForPassword, ScreenNotReady } from './device-error.ts';
import { hideAccount, mayNameAccount } from './account-text.ts';
import { type ScreenElement, findPrivate } from './private-controls.ts';
import { PRIVATE_TEXT, cleanText, isPrivate, normalize } from './visible-text.ts';
import { AppNotInFront } from './windows.ts';

const END = '</hierarchy>';
const FIELD = 'android.widget.EditText';
/** Characters to delete when the app does not say which field has the focus. */
const MOST_FIELDS = 100;

export function readNodes(dump: string, packageName: string): AndroidNode[] {
  return toNodes(readElements(dump, packageName)).nodes;
}

/**
 * Private controls and `accountText` are hidden, and `hidden` says where they were, for the picture to leave out.
 * Empty boxes are among them: then nobody knows where the text is.
 */
export function toNodes(elements: XmlElement[], accountText?: string) {
  const parts = elements.map(toScreenElement);
  const hidden = findPrivate(parts, accountText);
  const labels = findOwnLabels(elements);
  const dropped = new Set(labels.values());
  const nodes = parts
    .filter(({ element }) => !dropped.has(element))
    .map((part) => withLabel(toNode(part, hidden.has(part), accountText), labels.has(part.element)))
    .filter(isUseful);
  const namesAccount = ({ id, text, description }: ScreenElement) =>
    accountText !== undefined && [id, text, description].some((shown) => mayNameAccount(shown, accountText));
  return { nodes, hidden: parts.filter((part) => hidden.has(part) || namesAccount(part)).map(({ box }) => box) };
}

function toScreenElement(element: XmlElement): ScreenElement {
  const [text = '', description = ''] = readTexts(element.attributes);
  return { element, id: readId(element.attributes), text, description, box: parseBounds(element.attributes.bounds) };
}

/**
 * A link or button often holds its own name once more, as the label a person sees. Both are one control, and as two
 * neither could be named. The label has nothing of its own: no ID, no tap, and no other text. A name that is there
 * twice stays, because that can be a bug.
 */
function findOwnLabels(elements: XmlElement[]) {
  const labels = new Map<XmlElement, XmlElement>();
  for (const control of elements) {
    const { clickable, bounds } = control.attributes;
    if (clickable !== 'true' || isEmpty(parseBounds(bounds))) continue;
    const names = readTexts(control.attributes).filter(Boolean);
    const alike = listElements(control).filter(
      (inner) => isPlainText(inner) && names.includes(readTexts(inner.attributes)[0]!),
    );
    if (alike.length === 1) labels.set(control, alike[0]!);
  }
  return labels;
}

function isPlainText({ attributes, children }: XmlElement) {
  const { checkable, selected, bounds } = attributes;
  if (checkable === 'true' || selected === 'true' || attributes.class === FIELD || isEmpty(parseBounds(bounds)))
    return false;
  const [text, description] = readTexts(attributes);
  const isAlone = attributes.clickable !== 'true' && !attributes['resource-id'] && children.length === 0;
  return isAlone && Boolean(text) && (!description || description === text);
}

const isEmpty = ({ w, h }: Box) => w <= 0 || h <= 0;

/** A name that is seen counts as text, also when the control itself only has it as a description. */
const withLabel = (node: AndroidNode, hasLabel: boolean): AndroidNode =>
  hasLabel && !node.text ? { ...node, text: node.description } : node;

/** Everything that names or fills a control, as the app wrote it. For the checks of a sign-in, never for a tester. */
export function listTexts(elements: XmlElement[]): string[] {
  const texts = elements.flatMap(({ attributes }) => [ID_MARK + readId(attributes), ...readTexts(attributes)]);
  return [...new Set(texts.filter((text) => text && text !== ID_MARK))];
}

export function readElements(dump: string, packageName: string): XmlElement[] {
  const elements = readOwnElements(dump, packageName);
  if (elements.some(({ attributes }) => attributes.password !== 'false')) throw new AsksForPassword();
  return elements;
}

/** In characters. An empty field can give its hint. Suggestions may still be loading below it, which does not matter. */
export function measureFocusedField(dump: string, packageName: string) {
  const elements = readOwnElements(dump, packageName, { isLoadingAllowed: true });
  const field = elements.find(({ attributes }) => attributes.focused === 'true' && attributes.class === FIELD);
  return field ? decodeEntities(field.attributes.text ?? '').length : MOST_FIELDS;
}

/** The labels around the fields of a sign-in screen, never what a field holds. Only for an app without data. */
export function listTextsAroundFields(dump: string, packageName: string): string[] {
  const isField = ({ attributes }: XmlElement) => attributes.password !== 'false' || attributes.class === FIELD;
  return listTexts(readOwnElements(dump, packageName).filter((element) => !isField(element)));
}

function readOwnElements(dump: string, packageName: string, { isLoadingAllowed = false } = {}) {
  const elements = listElements(parseTree(dump));
  if (elements.length === 0) throw new ScreenNotReady('The screen is empty');
  if (elements.some(({ attributes }) => attributes.package !== packageName))
    throw new AppNotInFront('Another app is on the screen');
  if (!isLoadingAllowed && elements.some(({ attributes }) => attributes.class === 'android.widget.ProgressBar'))
    throw new ScreenNotReady('The app is still loading');
  return elements;
}

function parseTree(dump: string) {
  const [start, end] = [dump.indexOf('<?xml'), dump.lastIndexOf(END)];
  if (start < 0 || end < 0) {
    throw new ScreenNotReady('The screen could not be read. It may be moving all the time');
  }
  try {
    return parseXml(dump.slice(start, end + END.length), { allowsSingleQuotes: true });
  } catch {
    throw new ScreenNotReady('Android described the screen in an unknown way');
  }
}

function listElements(root: XmlElement): XmlElement[] {
  return root.children.flatMap((child) => [child, ...listElements(child)]);
}

function readTexts(attributes: XmlElement['attributes']) {
  // The title of a web page is on no screen of an app.
  const text = attributes.class === 'android.webkit.WebView' ? '' : attributes.text;
  return [text, attributes['content-desc']].map((shown) => decodeEntities(shown ?? ''));
}

/** Web frameworks number their elements anew on every visit, such as `:r1a:`. A replay would look for another number. */
const GENERATED_ID =
  /^(?::[rR][\da-z]+:|mui-\d+(?:-|$)|(?:radix|react-aria|headlessui-[a-z-]+?)-?(?::[rR][\da-z]+:|\d+))/;

function readId(attributes: XmlElement['attributes']) {
  const id = decodeEntities(attributes['resource-id'] ?? '');
  return GENERATED_ID.test(id) ? '' : id;
}

/** Its ID stays, so that it can still be used, unless that is private itself. */
function toNode(
  { element: { attributes }, id, text, description, box }: ScreenElement,
  isHidden: boolean,
  accountText?: string,
): AndroidNode {
  const show = (value: string) => cleanText(accountText ? hideAccount(value, accountText) : value);
  const shownId = isPrivate(id) ? '' : show(id);
  const texts = isHidden
    ? { id: shownId, text: text || description ? PRIVATE_TEXT : '', description: '' }
    : { id: shownId, text: show(text), description: show(description) };
  const isPartlyHidden = isHidden || [text, description].some((value) => show(value) !== normalize(value));
  return {
    ...texts,
    ...(isPartlyHidden && (text || description) ? { hiddenText: normalize(`${text}\n${description}`) } : {}),
    box,
    enabled: attributes.enabled === 'true',
    clickable: attributes.clickable === 'true',
    ...(attributes.class === FIELD ? { isField: true } : {}),
    ...(attributes.checkable === 'true' ? { isChecked: attributes.checked === 'true' } : {}),
    ...(attributes.selected === 'true' ? { isSelected: true } : {}),
  };
}

function parseBounds(bounds = ''): Box {
  const edges = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(bounds);
  if (!edges) throw new ScreenNotReady('Android described the screen in an unknown way');
  const [left = 0, top = 0, right = 0, bottom = 0] = edges.slice(1).map(Number);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Layout containers say nothing. A button without any name does, because a person cannot name it either. */
function isUseful({ id, text, description, clickable, box }: AndroidNode) {
  return box.w > 0 && box.h > 0 && Boolean(id || text || description || clickable);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string) {
  return text.replaceAll(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (entity, decimal, hex, name: string) => {
    if (name) return ENTITIES[name] ?? entity;
    const code = decimal ? Number(decimal) : Number.parseInt(hex as string, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}
