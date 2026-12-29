import type { ReactNode } from 'react';
import { useStore } from '../state/store.ts';
import { maxPanelWidth, panelWidth, ui } from '../state/ui.ts';
import { Resizer } from './Resizer.tsx';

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
  useStore(ui, (state) => state.isNarrow && state.view !== 'replay') ? OVER_CONTENT : undefined;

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
  const width = useStore(ui, panelWidth);
  const maxWidth = useStore(ui, maxPanelWidth);
  const isNarrow = useStore(ui, (state) => state.isNarrow);
  const overContentStyle = useOverContentStyle();
  return (
    <>
      {!isNarrow && <Resizer size="rightPanelWidth" label={resizerLabel} maxSize={maxWidth} />}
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
