import type { Page } from 'playwright-core';
import type { Locator } from '@probe/contract';

const MAX_CONTROLS_CHECKED = 30;
const MAX_REPORTED_CONTROLS = 4;
const MIN_CONTROL_SIZE_PX = 16;
const MODAL_SELECTOR =
  'dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"],.modal.show,.offcanvas.show';
const CONTROL_SELECTOR = 'button,a[href],input:not([type="hidden"]),select,textarea,[role="button"],[role="link"]';
const OVERLAY_ROLES = ['dialog', 'alertdialog', 'menu', 'listbox', 'tooltip', 'alert', 'status'];
const OVERLAY_PATTERN = '\\b(?:modal|dropdown-menu|popover|tooltip|toast|snackbar|cookie|consent)\\b';

/** A visible, interactive control that remains covered even after attempting to scroll it clear. */
export interface ObstructedControl {
  role: string;
  name: string;
  coveredBy: string;
  target: Locator;
}

interface RawCandidate {
  index: number;
  tagName: string;
  inputType: string;
  explicitRole: string;
  labelText: string;
}

interface ObstructionHit {
  index: number;
  coveredBy: string;
}

/**
 * Conservatively detects persistently obstructed interactive controls without disturbing page DOM or scroll state.
 * Excludes hidden/disabled/collapsed controls, legitimate modals/menus/toasts, and controls that can scroll clear.
 */
export async function findObstructedControls(page: Page): Promise<ObstructedControl[]> {
  try {
    const raw = await page
      .evaluate(collectEligibleControls, {
        maxChecked: MAX_CONTROLS_CHECKED,
        minSizePx: MIN_CONTROL_SIZE_PX,
        modalSelector: MODAL_SELECTOR,
        controlSelector: CONTROL_SELECTOR,
      })
      .catch(() => []);
    const candidates = raw.map(toCandidateMeta).filter((item) => item.name.length > 0);
    if (!candidates.length) return [];

    const provisional = await runProbePass(
      page,
      candidates.map((item) => item.index),
    );
    if (!provisional.length) return [];

    // Confirm across an animation frame to exclude transient fade-outs and layout shifts.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))).catch(() => {});
    const confirmed = await runProbePass(
      page,
      provisional.map((hit) => hit.index),
    );
    const byIndex = new Map(candidates.map((item) => [item.index, item]));
    return confirmed.flatMap((hit) => {
      const meta = byIndex.get(hit.index);
      return meta
        ? [{ role: meta.role, name: meta.name, coveredBy: hit.coveredBy, target: { role: meta.role, name: meta.name } }]
        : [];
    });
  } finally {
    await page
      .evaluate(() => {
        delete (window as unknown as Record<symbol, unknown>)[Symbol.for('probe.obstructedCandidates')];
      })
      .catch(() => {});
  }
}

function runProbePass(page: Page, indices: number[]) {
  return page
    .evaluate(probeStoredCandidates, {
      indices,
      maxReported: MAX_REPORTED_CONTROLS,
      overlayRoles: OVERLAY_ROLES,
      overlayPattern: OVERLAY_PATTERN,
    })
    .catch(() => []);
}

function toCandidateMeta(raw: RawCandidate) {
  return {
    index: raw.index,
    role: resolveControlRole(raw),
    name: raw.labelText.replace(/\s+/g, ' ').trim().slice(0, 80),
  };
}

function resolveControlRole({ explicitRole, tagName, inputType }: RawCandidate) {
  if (explicitRole) return explicitRole;
  if (tagName === 'A') return 'link';
  if (tagName === 'BUTTON') return 'button';
  if (tagName === 'SELECT') return 'combobox';
  if (tagName === 'INPUT' && ['checkbox', 'radio'].includes(inputType)) return inputType;
  if (tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(inputType)) return 'button';
  return 'textbox';
}

interface CollectConfig {
  maxChecked: number;
  minSizePx: number;
  modalSelector: string;
  controlSelector: string;
}

/** Collects up to maxChecked visible, unclipped interactive controls inside the active modal (or body). */
function collectEligibleControls(config: CollectConfig): RawCandidate[] {
  const isVisible = (element: Element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      if ((node instanceof HTMLElement && node.hidden) || node.hasAttribute('inert')) return false;
      if (node.getAttribute('aria-hidden') === 'true') return false;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (Number.parseFloat(style.opacity) < 0.1) return false;
      if (node === element && style.pointerEvents === 'none') return false;
    }
    return true;
  };
  const isClipped = (element: HTMLElement, rect: DOMRect) => {
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(parent);
      if (!/(hidden|clip)/.test(overflowX + overflowY)) continue;
      const box = parent.getBoundingClientRect();
      const overlapW = Math.min(rect.right, box.right) - Math.max(rect.left, box.left);
      const overlapH = Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
      if (box.width < 2 || box.height < 2 || overlapW < 8 || overlapH < 8) return true;
    }
    return false;
  };
  const modals = [...document.querySelectorAll(config.modalSelector)].filter(isVisible);
  const scope = (modals.at(-1) as HTMLElement | undefined) ?? document.body;
  if (!scope) return [];
  const stored: HTMLElement[] = [];
  const found: RawCandidate[] = [];
  for (const node of scope.querySelectorAll(config.controlSelector)) {
    if (stored.length >= config.maxChecked) break;
    if (!(node instanceof HTMLElement) || !isVisible(node)) continue;
    if (node.hasAttribute('disabled') || node.getAttribute('aria-disabled') === 'true') continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < config.minSizePx || rect.height < config.minSizePx || isClipped(node, rect)) continue;
    if (node.tabIndex < 0 && !/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(node.tagName)) continue;
    const val = node instanceof HTMLInputElement && /submit|button/.test(node.type) ? node.value : '';
    const hint = 'placeholder' in node ? (node as HTMLInputElement).placeholder || '' : '';
    const raw = node.getAttribute('aria-label') || node.innerText || node.textContent || val || hint || node.title;
    const labelText = (raw || '').trim();
    if (!labelText) continue;
    const inputType = (node.getAttribute('type') || 'text').toLowerCase();
    const explicitRole = node.getAttribute('role') || '';
    found.push({ index: stored.length, tagName: node.tagName, inputType, explicitRole, labelText });
    stored.push(node);
  }
  (window as unknown as Record<symbol, HTMLElement[]>)[Symbol.for('probe.obstructedCandidates')] = stored;
  return found;
}

interface ProbeConfig {
  indices: number[];
  maxReported: number;
  overlayRoles: string[];
  overlayPattern: string;
}

/** Scrolls candidate controls to center, tests multi-point hit occlusion, and restores window + ancestor scroll offsets. */
function probeStoredCandidates(config: ProbeConfig): ObstructionHit[] {
  const key = Symbol.for('probe.obstructedCandidates');
  const stored = (window as unknown as Record<symbol, HTMLElement[] | undefined>)[key];
  if (!stored?.length) return [];
  const [savedX, savedY] = [window.scrollX, window.scrollY];
  const savedAncestors = new Map<HTMLElement, [number, number]>();
  for (const index of config.indices)
    for (let parent = stored[index]?.parentElement ?? null; parent; parent = parent.parentElement)
      if (!savedAncestors.has(parent)) savedAncestors.set(parent, [parent.scrollLeft, parent.scrollTop]);
  const overlayRegex = new RegExp(config.overlayPattern, 'i');
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  const isLegitimate = (element: Element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const role = (node.getAttribute('role') || '').toLowerCase();
      const label = `${typeof node.className === 'string' ? node.className : ''} ${node.id}`;
      if (Number.parseFloat(getComputedStyle(node).opacity) < 0.85) return true;
      if (node.getAttribute('aria-modal') === 'true' || config.overlayRoles.includes(role)) return true;
      if (overlayRegex.test(label)) return true;
    }
    return false;
  };
  const topAt = (pointX: number, pointY: number) => {
    let top = document.elementFromPoint(pointX, pointY);
    while (top?.shadowRoot) {
      const inner = top.shadowRoot.elementFromPoint(pointX, pointY);
      if (!inner || inner === top) break;
      top = inner;
    }
    return top;
  };
  const hits: ObstructionHit[] = [];
  try {
    for (const index of config.indices) {
      const element = stored[index];
      if (!element?.isConnected) continue;
      element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const rect = element.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) continue;
      const midY = clamp(rect.top + rect.height / 2, 1, innerHeight - 2);
      const inset = Math.max(4, Math.min(10, rect.width * 0.25));
      const sampleXs = [rect.left + rect.width / 2, rect.left + inset, rect.right - inset];
      const samples = sampleXs.map((rawX) => topAt(clamp(rawX, 1, innerWidth - 2), midY));
      const center = samples[0];
      const blockers = samples.filter((hit) => hit && !element.contains(hit) && !hit.contains(element));
      if (!center || element.contains(center) || center.contains(element)) continue;
      if (blockers.length < 2 || blockers.some((hit) => isLegitimate(hit!))) continue;
      const cls = typeof center.className === 'string' ? center.className.trim().split(/\s+/)[0] || '' : '';
      hits.push({ index, coveredBy: cls ? `${center.tagName.toLowerCase()}.${cls}` : center.tagName.toLowerCase() });
      if (hits.length >= config.maxReported) break;
    }
    return hits;
  } finally {
    for (const [node, [left, top]] of savedAncestors)
      if (node.isConnected) Object.assign(node, { scrollLeft: left, scrollTop: top });
    window.scrollTo({ left: savedX, top: savedY, behavior: 'instant' });
  }
}
