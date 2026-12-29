import { bridge } from '../bridge.ts';
import { showError } from '../state/data-store.ts';

/** Folder input; the shell adds a native picker. */
export function FolderField({
  value,
  onChange,
  placeholder,
  label = 'Folder',
  canBePackagedApp = false,
}: {
  value: string;
  onChange: (path: string) => void;
  placeholder?: string;
  label?: string;
  /** On macOS a packaged app is a folder that looks like a file. */
  canBePackagedApp?: boolean;
}) {
  const input = (
    <input
      className="in m"
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
    />
  );
  if (!bridge)
    return (
      <label className="lb">
        {label}
        {input}
      </label>
    );
  return (
    <div className="lb">
      {label}
      <span style={{ display: 'flex', gap: 6 }}>
        {input}
        <button
          type="button"
          className="b"
          style={{ height: 32, color: 'var(--tx)' }}
          onClick={() =>
            void (canBePackagedApp ? bridge!.chooseApp() : bridge!.chooseFolder()).then((folder) => {
              if (folder) onChange(folder);
            }, showError)
          }
        >
          Choose
        </button>
      </span>
    </div>
  );
}
