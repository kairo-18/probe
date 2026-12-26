import { mod } from '../../bridge.ts';
import { SHORTCUT_HELP } from '../../lib/shortcuts.ts';

export function ShortcutList() {
  return SHORTCUT_HELP.map((shortcut) => (
    <div key={shortcut.name} style={{ display: 'flex', padding: '7px 0', borderTop: '1px solid var(--line)' }}>
      <span style={{ flex: 1 }}>{shortcut.name}</span>
      <span style={{ color: 'var(--tx3)', width: 110 }}>{shortcut.where}</span>
      <span className="m" style={{ width: 80, textAlign: 'right' }}>
        {shortcut.keys(mod)}
      </span>
    </div>
  ));
}
