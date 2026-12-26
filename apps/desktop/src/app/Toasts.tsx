import { useEffect } from 'react';
import { Icon } from '../components/parts.tsx';
import { showFor } from '../lib/toasts.ts';
import { useStore } from '../state/store.ts';
import { dropToast, ui } from '../state/ui.ts';

export function Toasts() {
  const { t, waiting } = useStore(ui, (s) => ({ t: s.toasts[0], waiting: s.toasts.length - 1 }));
  const id = t?.id;
  useEffect(() => { if (id === undefined) return; const timer = setTimeout(() => dropToast(id), showFor(waiting)); return () => clearTimeout(timer); }, [id, waiting]);
  return (
    <div role="status">
      {t && (
        <div style={{ position: 'absolute', left: 10, bottom: 54, width: 226, display: 'flex', gap: 10, background: 'var(--raise)', border: '1px solid var(--line2)', borderRadius: 7, padding: '10px 6px 10px 12px', zIndex: 20, boxShadow: '0 8px 24px rgba(0,0,0,.3)' }}>
          <i aria-hidden="true" style={{ width: 2, background: t.color, flex: 'none' }} />
          <div style={{ flex: 1, minWidth: 0, paddingTop: 3, overflowWrap: 'anywhere' }}><div>{t.text}</div>{t.action && <button className="b" onClick={() => { dropToast(t.id); t.action!.run(); }} style={{ marginTop: 8, height: 26 }}>{t.action.label}</button>}</div>
          <button className="g" aria-label="Dismiss message" onClick={() => dropToast(t.id)} style={{ height: 24, minWidth: 24, padding: '0 4px' }}><Icon d="close" /></button>
        </div>
      )}
    </div>
  );
}
