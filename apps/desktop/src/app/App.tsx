import { type RefObject, useLayoutEffect, useRef } from 'react';
import { chrome } from '../bridge.ts';
import { Resizer } from '../components/Resizer.tsx';
import { data } from '../state/data-store.ts';
import { useStore } from '../state/store.ts';
import { isSidebarOpen, setWindowWidth, ui } from '../state/ui.ts';
import { Dialogs } from './dialogs/Dialogs.tsx';
import { MainPanel } from './MainPanel.tsx';
import { Palette } from './Palette.tsx';
import { Sidebar } from './Sidebar.tsx';
import { SidebarMenu } from './SidebarMenu.tsx';
import { Toasts } from './Toasts.tsx';
import { useKeyboard } from './useKeyboard.ts';

export function App() {
  const appRef = useRef<HTMLDivElement>(null);
  const theme = useStore(data, (state) => state.settings.theme);
  const narrow = useStore(ui, (state) => state.isNarrow);
  const showSidebar = useStore(ui, isSidebarOpen);
  const isPaletteOpen = useStore(ui, (state) => !!state.palette);
  const menu = useStore(ui, (state) => state.menu);
  const isDialogOpen = useStore(ui, (state) => !!state.dialog);
  useKeyboard();
  useWindowWidth(appRef);
  return (
    <div
      className="pb"
      data-theme={theme}
      data-native={chrome === 'native' ? 'mac' : undefined}
      ref={appRef}
      tabIndex={-1}
      style={{
        height: '100vh',
        minHeight: 480,
        display: 'flex',
        position: 'relative',
        overflow: 'hidden',
        outline: 'none',
        background: 'var(--bg)',
        color: 'var(--tx)',
        font: "13px/1.45 'IBM Plex Sans', 'Segoe UI', sans-serif",
      }}
    >
      <div inert={isPaletteOpen || isDialogOpen} style={{ flex: 1, minWidth: 0, display: 'flex' }}>
        {showSidebar && (
          <>
            <Sidebar />
            {!narrow && <Resizer size="sidebarWidth" label="Resize sidebar" />}
          </>
        )}
        <MainPanel />
      </div>
      {(!showSidebar || narrow) && <Toasts isFloating />}
      {menu && <SidebarMenu key={menu.kind + menu.id} menu={menu} />}
      {isPaletteOpen && <Palette />}
      {isDialogOpen && <Dialogs />}
    </div>
  );
}

/** Keeps the width in the UI state: narrow windows have another layout. */
function useWindowWidth(appRef: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const app = appRef.current!;
    const measure = () => {
      if (app.clientWidth) setWindowWidth(app.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(app);
    return () => observer.disconnect();
  }, [appRef]);
}
