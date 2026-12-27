import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';

/** Palette and dialogs: focus starts inside, stays inside, and goes back where it was. */
export function ModalOverlay({
  label,
  onClose,
  isNearTop,
  maxWidth,
  children,
  style,
}: {
  label: string;
  onClose: () => void;
  isNearTop?: boolean;
  maxWidth: number;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const focusedBefore = document.activeElement as HTMLElement | null;
    const initialFocus = container.current?.querySelector<HTMLElement>('[data-focus]') ?? container.current;
    initialFocus?.focus({ preventScroll: true });
    return () => queueMicrotask(() => restoreFocus(focusedBefore));
  }, []);
  const keepFocusInside = (event: KeyboardEvent) => {
    if (event.key !== 'Tab' || !container.current) return;
    const focusable = findFocusable(container.current);
    const first = focusable[0];
    const last = focusable.at(-1);
    const isLeaving = document.activeElement === (event.shiftKey ? first : last);
    if (first && last && !isLeaving && document.activeElement !== container.current) return;
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  };
  return (
    <div
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          onClose();
        }
      }}
      onKeyDown={keepFocusInside}
      style={{
        position: 'absolute',
        inset: 0,
        background: 'rgba(8,9,10,.55)',
        zIndex: 30,
        display: 'flex',
        justifyContent: 'center',
        alignItems: isNearTop ? 'flex-start' : 'center',
        padding: isNearTop ? '12vh 16px 16px' : 16,
      }}
    >
      <div
        ref={container}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        style={{
          width: '100%',
          maxWidth,
          background: 'var(--bg)',
          border: '1px solid var(--line2)',
          borderRadius: 9,
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
          outline: 'none',
          ...style,
        }}
      >
        {children}
      </div>
    </div>
  );
}

function findFocusable(container: HTMLElement): HTMLElement[] {
  const candidates = container.querySelectorAll<HTMLElement>(
    'button:not(:disabled),input:not(:disabled),textarea,select,[tabindex="0"]',
  );
  return [...candidates].filter((element) => element.tabIndex >= 0);
}

/** The element may be gone or behind another overlay: then the app itself gets the focus. */
function restoreFocus(element: HTMLElement | null): void {
  // A replacement dialog has already taken focus.
  if (document.activeElement?.closest('[role="dialog"]')) return;
  const canFocus = element?.isConnected && element !== document.body && !element.closest('[inert]');
  const target = canFocus ? element : document.querySelector<HTMLElement>('.pb');
  target?.focus({ preventScroll: true });
}
