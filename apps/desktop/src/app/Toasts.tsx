import { useEffect } from 'react';
import { Icon } from '../components/icons.tsx';
import { toastDuration } from '../lib/toasts.ts';
import { useStore } from '../state/store.ts';
import { dismissToast, ui } from '../state/ui.ts';

const FLOATING = {
  position: 'absolute',
  left: 10,
  bottom: 54,
  width: 226,
  zIndex: 20,
  boxShadow: '0 8px 24px rgba(0,0,0,.3)',
} as const;

/** In the sidebar it takes its own place. Without a sidebar it lies over the window. */
export function Toasts({ isFloating }: { isFloating?: boolean }) {
  const toast = useStore(ui, (state) => state.toasts[0]);
  const waitingCount = useStore(ui, (state) => state.toasts.length - 1);
  const id = toast?.id;
  useEffect(() => {
    if (id === undefined) return;
    const timer = setTimeout(() => dismissToast(id), toastDuration(waitingCount));
    return () => clearTimeout(timer);
  }, [id, waitingCount]);
  return (
    <div role="status">
      {toast && (
        <div
          style={{
            ...(isFloating ? FLOATING : { margin: '0 10px 10px' }),
            display: 'flex',
            gap: 10,
            background: 'var(--raise)',
            border: '1px solid var(--line2)',
            borderRadius: 7,
            padding: '10px 6px 10px 12px',
          }}
        >
          <i aria-hidden="true" style={{ width: 2, background: toast.color, flex: 'none' }} />
          <div style={{ flex: 1, minWidth: 0, paddingTop: 3, overflowWrap: 'anywhere' }}>
            <div>{toast.text}</div>
            {toast.action && (
              <button
                className="b"
                onClick={() => {
                  dismissToast(toast.id);
                  toast.action!.run();
                }}
                style={{ marginTop: 8, height: 26 }}
              >
                {toast.action.label}
              </button>
            )}
          </div>
          <button
            className="g"
            aria-label="Dismiss message"
            onClick={() => dismissToast(toast.id)}
            style={{ height: 24, minWidth: 24, padding: '0 4px' }}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
    </div>
  );
}
