import { type KeyboardEvent, useRef } from 'react';

/**
 * Tab list behaviour: one tab stop, arrows move. After a mouse click the arrows are left to the view
 * (in Replay they step through the recording), as in the design.
 */
export function useTabs<T extends string>(
  ids: readonly T[],
  selectedId: T,
  onSelect: (id: T) => void,
  group: string,
  isVertical = false,
) {
  const wasClicked = useRef(false);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>, id: T) => {
    const target = targetIndex(event.key, ids.indexOf(id), ids.length, isVertical);
    if (target === null || wasClicked.current) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect(ids[target]!);
    const tabList = event.currentTarget.closest('[role=tablist]');
    tabList?.querySelectorAll<HTMLElement>('[data-tab]')[target]?.focus();
  };

  return {
    list: { role: 'tablist', 'aria-orientation': isVertical ? 'vertical' : 'horizontal' } as const,
    tab: (id: T) =>
      ({
        role: 'tab',
        id: `${group}-tab-${id}`,
        'aria-selected': id === selectedId,
        'aria-controls': `${group}-panel`,
        tabIndex: id === selectedId ? 0 : -1,
        'data-tab': '',
        onPointerDown: () => {
          wasClicked.current = true;
        },
        onBlur: () => {
          wasClicked.current = false;
        },
        onClick: () => onSelect(id),
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => handleKeyDown(event, id),
      }) as const,
    panel: { role: 'tabpanel', id: `${group}-panel`, 'aria-labelledby': `${group}-tab-${selectedId}` } as const,
  };
}

/** The tab a key moves to, wrapping round, or null for other keys. */
function targetIndex(key: string, current: number, count: number, isVertical: boolean): number | null {
  switch (key) {
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case isVertical ? 'ArrowUp' : 'ArrowLeft':
      return (current - 1 + count) % count;
    case isVertical ? 'ArrowDown' : 'ArrowRight':
      return (current + 1) % count;
    default:
      return null;
  }
}
