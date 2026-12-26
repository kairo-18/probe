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
  const line = snapshot
    .split('\n')
    .find((candidate) => candidate.includes('[ref=' + ref + ']'))
    ?.trim();
  if (!line) throw Error('Stale ref. Call read_page and use the full current ref.');
  const [, role, name] = line.match(/^- (\w+)(?: "([^"]+)")?/) || [];
  return { role, name };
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
