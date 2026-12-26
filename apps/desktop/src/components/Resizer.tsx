import type { KeyboardEvent, PointerEvent } from 'react';
import { trackPointer } from '../lib/drag.ts';
import { useStore } from '../state/store.ts';
import { PANEL_LIMITS, type PanelSizeKey, ui } from '../state/ui.ts';

const KEYBOARD_STEP = 16;
/** `direction` is 1 when moving right or down makes the panel larger. */
const AXES: Record<PanelSizeKey, { isHorizontal: boolean; direction: 1 | -1 }> = {
  sidebarWidth: { isHorizontal: true, direction: 1 },
  rightPanelWidth: { isHorizontal: true, direction: -1 },
  dockHeight: { isHorizontal: false, direction: -1 },
};

/** Divider: drag, or arrow keys in the divider's own direction. */
export function Resizer({ size, label }: { size: PanelSizeKey; label: string }) {
  const value = useStore(ui, (state) => state[size]);
  const { isHorizontal, direction } = AXES[size];
  const { min, max } = PANEL_LIMITS[size];
  const resize = (newSize: number) => ui.set({ [size]: Math.max(min, Math.min(max, newSize)) });

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    const pointerPosition = (pointer: { clientX: number; clientY: number }) =>
      isHorizontal ? pointer.clientX : pointer.clientY;
    const startPosition = pointerPosition(event);
    const startSize = ui.get()[size];

    const app = event.currentTarget.closest('.pb');
    const cursorClass = isHorizontal ? 'resizing-x' : 'resizing-y';
    app?.classList.add(cursorClass);
    trackPointer(
      (pointer) => resize(startSize + direction * (pointerPosition(pointer) - startPosition)),
      () => app?.classList.remove(cursorClass),
    );
  };

  const sizeForKey = (key: string): number | null => {
    const current = ui.get()[size];
    switch (key) {
      case isHorizontal ? 'ArrowLeft' : 'ArrowUp':
        return current - direction * KEYBOARD_STEP;
      case isHorizontal ? 'ArrowRight' : 'ArrowDown':
        return current + direction * KEYBOARD_STEP;
      case 'Home':
        return min;
      case 'End':
        return max;
      default:
        return null;
    }
  };
  const handleKeyDown = (event: KeyboardEvent) => {
    const newSize = sizeForKey(event.key);
    if (newSize === null) return;
    event.preventDefault();
    event.stopPropagation();
    resize(newSize);
  };

  return (
    <div
      className={isHorizontal ? 'hx' : 'hy'}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      onPointerDown={startDrag}
      onKeyDown={handleKeyDown}
    />
  );
}
