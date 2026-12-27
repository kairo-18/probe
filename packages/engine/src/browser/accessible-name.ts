import type { Locator as PageElement } from 'playwright-core';

/** Role and name as the page snapshot shows them, computed by the browser. Never the value of a field. */
export async function readAccessibleName(element: PageElement) {
  const [firstLine = ''] = (await element.ariaSnapshot({ timeout: 500 })).split('\n');
  // - button "Send": child text      or, when the name has special characters:      - 'button "Send: now"'
  const quotedKey = /^- '((?:[^']|'')*)'/.exec(firstLine)?.[1]?.replaceAll("''", "'");
  const [, role = '', name = '""'] = /^(\w+)(?: ("(?:[^"\\]|\\.)*"))?/.exec(quotedKey ?? firstLine.slice(2)) ?? [];
  // Plain text without a role is written as "- text: ...".
  return { role: role === 'text' ? '' : role, name: JSON.parse(name) as string };
}
