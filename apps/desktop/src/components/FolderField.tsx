import { bridge } from '../bridge.ts';
import { showError } from '../state/data-store.ts';

/** Folder input; the shell adds a native picker. */
export function FolderField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (path: string) => void;
  placeholder?: string;
}) {
  const input = (
    <input
      className="in m"
      aria-label="Folder"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
    />
  );
  if (!bridge) return <label className="lb">Folder{input}</label>;
  return (
    <div className="lb">
      Folder
      <span style={{ display: 'flex', gap: 6 }}>
        {input}
        <button
          type="button"
          className="b"
          style={{ height: 32, color: 'var(--tx)' }}
          onClick={() =>
            void bridge!.chooseFolder().then((folder) => {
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
