/** Follows the pointer until the button is released, also outside the element and the window. */
export function trackPointer(onMove: (event: PointerEvent) => void, onEnd?: () => void): void {
  const stop = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    onEnd?.();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}
