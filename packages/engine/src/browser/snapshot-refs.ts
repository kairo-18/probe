import type { Locator as PageElement, Page } from 'playwright-core';
import type { Locator } from '@probe/contract';
import { locate, locateByRef } from './elements.ts';

export interface ResolvedRef {
  element: PageElement;
  /** Finds the same element again in a later replay, when the ref no longer exists. */
  locator: Locator;
  label: string;
}

/** Turns a short-lived snapshot ref ("e5") into its element and a locator that survives a reload. */
export async function resolveSnapshotRef(page: Page, ref: string, snapshot: string): Promise<ResolvedRef> {
  const { role, name } = readSnapshotLine(ref, snapshot);
  const element = await chooseActionElement(locateByRef(page, ref), role);
  const { css, label } = await describeElement(element);

  const locator: Locator = { css };
  if (role && name && role !== 'cell' && (await isOnlyMatch(page, { role, name })))
    Object.assign(locator, { role, name });
  return { locator, element, label: name || label || role || ref };
}

function readSnapshotLine(ref: string, snapshot: string) {
  const needle = `[ref=${ref}]`;
  for (const rawLine of snapshot.split('\n')) {
    const parsed = parseAriaLine(rawLine.trim());
    if (parsed && parsed.metadata.includes(needle)) return { role: parsed.role, name: parsed.name };
  }
  throw Error('Stale ref. Use a current one from the page below.');
}

function parseAriaLine(line: string) {
  if (!line.startsWith('- ')) return null;
  let body = line.slice(2);
  if (body.startsWith("'")) {
    const endQuote = body.lastIndexOf("'");
    if (endQuote <= 0) return null;
    body = body.slice(1, endQuote).replaceAll("''", "'");
  }
  const match = /^([a-z][\w-]*)(?: "((?:[^"\\]|\\.)*)")?((?:\s+\[[^\]]+\])*)(?::|\s|$)/i.exec(body);
  if (!match) return null;
  const [, role, rawName, metadata = ''] = match;
  const name = rawName?.replace(/\\(["\\])/g, '$1');
  return { role, name, metadata };
}

/** The snapshot folds a link without address into its cell: act on the link, not on the middle of the cell. */
async function chooseActionElement(element: PageElement, role: string | undefined) {
  if (role !== 'cell') return element;
  const controlsInCell = element.locator('a,button,[onclick]');
  return (await controlsInCell.count()) === 1 ? controlsInCell : element;
}

async function isOnlyMatch(page: Page, locator: Locator) {
  return (await locate(page, locator).count()) === 1;
}

/** Runs in the page: a CSS path from the nearest stable ancestor, and a readable label. */
function describeElement(element: PageElement) {
  return element.evaluate((node) => {
    const stableAttributes = ['data-testid', 'name', 'aria-label'];
    const path: string[] = [];
    for (let current: Element | null = node; current; current = current.parentElement) {
      const { id, localName, parentElement } = current;
      if (id) {
        path.unshift('#' + CSS.escape(id));
        break;
      }
      const attribute = stableAttributes.find((name) => current.hasAttribute(name));
      if (attribute) {
        path.unshift(`${localName}[${attribute}="${CSS.escape(current.getAttribute(attribute)!)}"]`);
        break;
      }
      const position = parentElement ? [...parentElement.children].indexOf(current) + 1 : 0;
      path.unshift(localName + (position ? `:nth-child(${position})` : ''));
    }
    const text = node.textContent?.trim().slice(0, 100);
    return {
      css: path.join(' > '),
      label: node.getAttribute('aria-label') || text || node.getAttribute('name') || '',
    };
  });
}
