// Reads the output of `uiautomator dump`. App text is untrusted: it is cleaned here and only ever returned as data.
import type { Box } from '@probe/contract';
import { type XmlElement, parseXml } from '../../../../../eval/android/manifest-xml.ts';
import type { AndroidNode } from '../device.ts';
import { DeviceError, ScreenNotReady } from './device-error.ts';
import { SecretMask } from '../../safety/secret-mask.ts';
import { maskUserText } from '../../safety/user-text-secrets.ts';
import { cleanText } from './visible-text.ts';
import { AppNotInFront } from './windows.ts';

const END = '</hierarchy>';

export function readNodes(dump: string, packageName: string): AndroidNode[] {
  const elements = listElements(parseTree(dump));
  if (elements.length === 0) throw new ScreenNotReady('The screen is empty');
  if (elements.some(({ attributes }) => attributes.package !== packageName)) {
    throw new AppNotInFront('Another app is on the screen');
  }
  if (elements.some(({ attributes }) => attributes.password !== 'false')) {
    throw new DeviceError('This screen asks for a password. Probe does not read it');
  }
  if (elements.some(({ attributes }) => attributes.class === 'android.widget.ProgressBar'))
    throw new ScreenNotReady('The app is still loading');
  return elements.map(toNode).filter(isUseful);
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

/** Withholding the tree also withholds both raw captures from recording and model tools. */
function safeValue(text: string) {
  const value = cleanText(text);
  const mask = new SecretMask();
  const hasSecret =
    /\[(?:email|token|number|masked)\]/.test(value) ||
    maskUserText(text) !== text ||
    maskUserText(value) !== value ||
    mask.maskText(text) !== text ||
    mask.maskText(value) !== value ||
    text.length > 500;
  if (hasSecret) throw new DeviceError('This screen may contain private or truncated data. Probe did not record it.');
  return value;
}

function toNode({ attributes }: XmlElement): AndroidNode {
  return {
    id: safeValue(decodeEntities(attributes['resource-id'] ?? '')),
    text: safeValue(decodeEntities(attributes.text ?? '')),
    description: safeValue(decodeEntities(attributes['content-desc'] ?? '')),
    box: parseBounds(attributes.bounds),
    enabled: attributes.enabled === 'true',
    clickable: attributes.clickable === 'true',
    ...(attributes.class === 'android.widget.EditText' ? { isField: true } : {}),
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
