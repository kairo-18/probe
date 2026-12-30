import { useEffect } from 'react';
import { type Focus, matchShortcut } from '../lib/shortcuts.ts';
import { data } from '../state/data-store.ts';
import { launchFromForm } from '../state/new-session.ts';
import { performAction } from '../state/shortcut-actions.ts';
import { ui } from '../state/ui.ts';

const REFOCUS_DELAY_MS = 30;

/** Shortcuts for the whole window. */
export function useKeyboard(): void {
  useEffect(() => {
    let refocusTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefocus = () => {
      clearTimeout(refocusTimer);
      refocusTimer = setTimeout(refocusAppIfLost, REFOCUS_DELAY_MS);
    };
    window.addEventListener('keydown', handleKeyDown);
    const observer = new MutationObserver(scheduleRefocus);
    observer.observe(document.getElementById('root')!, { childList: true, subtree: true });
    return () => {
      clearTimeout(refocusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      observer.disconnect();
    };
  }, []);
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing) return;
  const { view, palette, dialog, menu } = ui.get();
  const pressed = { key: event.key, meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey };
  const isOverlayOpen = !!(palette || dialog || menu);
  const action = matchShortcut(pressed, view, focusKind(document.activeElement), isOverlayOpen);
  if (action === 'launch') {
    event.preventDefault();
    void launchFromForm();
    return;
  }
  const isHandled = action && data.get().phase === 'ready' && performAction(action);
  if (isHandled) event.preventDefault();
}

function focusKind(element: Element | null): Focus {
  if (element instanceof HTMLInputElement) return element.type === 'range' ? 'range' : 'text';
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return 'text';
  // Space on the tab already open would do nothing, so it belongs to the view.
  const isOpenTab = element?.matches('[role=tab][aria-selected=true]');
  return element instanceof HTMLButtonElement && !isOpenTab ? 'button' : 'other';
}

/** A control that disappears while focused would leave the focus nowhere: put it back on the app. */
function refocusAppIfLost(): void {
  const focused = document.activeElement;
  if (!focused || focused === document.body) document.querySelector<HTMLElement>('.pb')?.focus({ preventScroll: true });
}
