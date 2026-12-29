import { SegmentedControl } from '../../components/controls.tsx';
import { data } from '../../state/data-store.ts';
import { editForm, form } from '../../state/form.ts';
import { useStore } from '../../state/store.ts';
import { FormSection } from './FormSection.tsx';

/** Absent without Android testing, so that web sessions look as designed. */
export function PlatformField() {
  const isAndroidEnabled = useStore(data, (state) => state.androidEnabled);
  const platform = useStore(form, (state) => state.platform);
  if (!isAndroidEnabled) return null;
  return (
    <FormSection title="Platform">
      <SegmentedControl
        label="Platform"
        value={platform}
        onSelect={(choice) => editForm({ platform: choice })}
        options={[
          { id: 'web', label: 'Web app' },
          { id: 'android', label: 'Android app, preview' },
        ]}
      />
    </FormSection>
  );
}
