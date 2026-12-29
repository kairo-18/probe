import { bridge } from '../bridge.ts';
import { showError } from '../state/data-store.ts';

/** Path of a development build; the shell adds a native picker. */
export function ApkField({
  apk,
  isInvalid,
  isDisabled,
  onChange,
}: {
  apk: string;
  isInvalid?: boolean;
  isDisabled?: boolean;
  onChange: (path: string) => void;
}) {
  const choose = () =>
    void bridge?.chooseApk().then((path) => {
      if (path) onChange(path);
    }, showError);
  return (
    <span style={{ display: 'flex', gap: 6 }}>
      <input
        className="in m"
        aria-label="APK path"
        aria-invalid={isInvalid}
        value={apk}
        disabled={isDisabled}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        placeholder="/path/to/app-debug.apk"
      />
      {bridge && (
        <button
          type="button"
          className="b"
          disabled={isDisabled}
          style={{ height: 32, color: 'var(--tx)' }}
          onClick={choose}
        >
          Choose APK…
        </button>
      )}
    </span>
  );
}
