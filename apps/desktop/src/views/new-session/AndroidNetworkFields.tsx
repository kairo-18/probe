import { Switch } from '../../components/controls.tsx';
import type { AndroidFormValues } from '../../lib/android.ts';
import { editAndroidForm } from '../../state/android-form.ts';
import { FormSection } from './FormSection.tsx';

interface AndroidNetworkFieldsProps {
  values: AndroidFormValues;
  isInvalid: boolean;
}

/** Not in the design: what the app may reach besides its own device. */
export function AndroidNetworkFields({ values, isInvalid }: AndroidNetworkFieldsProps) {
  const { hasInternet, localPorts, resetCommand } = values;
  return (
    <FormSection title="Network" field="localPorts" gap={8}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <Switch
          isOn={hasInternet}
          label="Allow internet"
          onToggle={() => editAndroidForm({ hasInternet: !hasInternet })}
        />
        <span aria-hidden="true">Allow internet</span>
      </div>
      <span style={{ color: 'var(--tx2)' }}>
        {hasInternet
          ? 'What the tester does online is real: it can send, change and order things. Use a test account. Probe blocks its connections to your home network.'
          : 'Off: the app reaches only the local servers you name here.'}
      </span>
      <label className="lb">
        Ports of local servers
        <input
          className="in m"
          value={localPorts}
          aria-invalid={isInvalid}
          onChange={(event) => editAndroidForm({ localPorts: event.target.value })}
          placeholder="None, or ports such as 3000, 8081"
        />
        <span style={{ color: 'var(--tx2)' }}>
          The app finds them on this computer as localhost or 10.0.2.2. Start the servers first.
        </span>
      </label>
      {(hasInternet || localPorts.trim()) && (
        <label className="lb">
          Command that resets the server’s data, if there is one
          <input
            className="in m"
            value={resetCommand}
            maxLength={1000}
            onChange={(event) => editAndroidForm({ resetCommand: event.target.value })}
            placeholder="cp ~/shop/clean.db ~/shop/app.db"
          />
          <span style={{ color: 'var(--tx2)' }}>
            Runs in your home folder before every start of the app, so that each replay meets the same data. If the app
            has a sign-in, let it bring back data from after you signed in. Without it, a replay that starts with other
            data gives no verdict.
          </span>
        </label>
      )}
    </FormSection>
  );
}
