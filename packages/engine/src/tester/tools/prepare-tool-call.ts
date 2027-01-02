import type { Locator as PageElement } from 'playwright-core';
import type { Box, ReplayAction } from '@probe/contract';
import type { BrowserTab } from '../../browser/browser-tab.ts';
import { findBrokenImages } from '../../browser/broken-images.ts';
import { findCoveringElement, measureBox, scrollsSideways } from '../../browser/elements.ts';
import { isElectronAddress } from '../../electron/electron-address.ts';
import { resolveSnapshotRef } from '../../browser/snapshot-refs.ts';
import { isForbiddenDestructiveControl } from '../../safety/destructive-controls.ts';
import { type ActionInput, TOOLS } from './tool-definitions.ts';

export interface ToolCallContext {
  /** The page as the tester last saw it: refs point into this. */
  snapshot: string;
  instructions: string;
  targetUrl: string;
}

/** A tool call that is understood but not performed yet. */
export interface PreparedToolCall {
  /** The browser action to perform, for tools that act. */
  action?: ReplayAction;
  element?: PageElement;
  /** What the call is about, as shown in the timeline. */
  label: string;
  detail: string;
  box: Box | null;
}

export async function prepareToolCall(
  tab: BrowserTab,
  toolName: string,
  args: Record<string, unknown>,
  context: ToolCallContext,
): Promise<PreparedToolCall> {
  const { ref, url, key, value, text } = args as Record<string, string>;
  const { times, until } = args as { times?: number; until?: string };
  const resolved = ref ? await resolveSnapshotRef(tab.page, ref, context.snapshot) : null;
  if (resolved && isForbiddenDestructiveControl(resolved.label, context.instructions))
    throw Error('Destructive action blocked');

  const input = { url, key, value, text, times, until, target: resolved?.locator } as ActionInput;
  const action = TOOLS[toolName]?.toAction?.(input);
  if (action?.do === 'goto') action.path = toPathOnTarget(action.path, context.targetUrl);

  const element = resolved?.element;
  const address = action?.do === 'goto' ? describeStart(action.path, context.targetUrl) : url;
  return {
    action,
    element,
    label: resolved?.label || text || address || TOOLS[toolName]?.label || toolName.replaceAll('_', ' '),
    detail: toolName === 'check_layout' ? await describeLayout(tab, element) : (value ?? key ?? ''),
    box: element ? await measureBox(element) : null,
  };
}

/** What `open` opens, as the timeline says it. */
function describeStart(path: string, targetUrl: string) {
  return isElectronAddress(targetUrl) ? 'a new copy of the app' : path;
}

/** Recorded paths are relative, so that a finding can be replayed against another deployment. */
function toPathOnTarget(address: string, targetUrl: string) {
  // A desktop app has no address to open: it starts at its first window.
  if (isElectronAddress(targetUrl)) return '/';
  const target = new URL(targetUrl);
  const destination = new URL(address, target);
  if (destination.origin !== target.origin) throw Error('Blocked outside target origin');
  return destination.pathname + destination.search + destination.hash;
}

async function describeLayout(tab: BrowserTab, element?: PageElement) {
  const facts: string[] = [];
  if (element) {
    const covering = await findCoveringElement(element);
    facts.push(covering ? 'covered by ' + covering.replace(/\.$/, '') : 'not covered');
  }
  facts.push((await scrollsSideways(tab.page)) ? 'page scrolls sideways' : 'no sideways scroll');
  const broken = await findBrokenImages(tab.page);
  if (broken.length) {
    const paths = broken
      .slice(0, 3)
      .map((image) => image.srcPath || '(unnamed)')
      .join(', ');
    facts.push(`${broken.length} broken visible image(s): ${paths}`);
  }
  return facts.join(', ');
}
