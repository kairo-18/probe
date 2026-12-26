import type { ReactNode } from 'react';
import { useStore } from '../state/store.ts';
import { ui } from '../state/ui.ts';
import { Resizer } from './Resizer.tsx';

const VERY_NARROW_WINDOW_WIDTH = 700;

/** In a very narrow window side panels lie over the content instead of squeezing it. */
const OVER_CONTENT = {
  position: 'absolute',
  right: 0,
  top: 0,
  bottom: 0,
  zIndex: 4,
  background: 'var(--bg)',
  maxWidth: '100%',
} as const;

export const useOverContentStyle = () =>
  useStore(ui, (state) => state.windowWidth < VERY_NARROW_WINDOW_WIDTH) ? OVER_CONTENT : undefined;

/** The resizable panel on the right of a view. */
export function SidePanel({
  label,
  resizerLabel,
  children,
}: {
  label: string;
  resizerLabel: string;
  children: ReactNode;
}) {
  const width = useStore(ui, (state) => state.rightPanelWidth);
  const overContentStyle = useOverContentStyle();
  return (
    <>
      {!overContentStyle && <Resizer size="rightPanelWidth" label={resizerLabel} />}
      <aside
        aria-label={label}
        style={{
          width,
          flex: 'none',
          borderLeft: '1px solid var(--line)',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          ...overContentStyle,
        }}
      >
        {children}
      </aside>
    </>
  );
}
