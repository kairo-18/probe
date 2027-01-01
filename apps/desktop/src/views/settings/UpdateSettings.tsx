import type { AppUpdate } from '../../bridge.ts';
import { appUpdate, checkForUpdate, requestRestart } from '../../state/app-update.ts';
import { useStore } from '../../state/store.ts';
import { SettingRow } from './SettingRow.tsx';

export function UpdateSettings() {
  const update = useStore(appUpdate, (state) => state);
  const title = update.version ? `Probe ${update.version}` : 'Probe';
  return (
    <div role="status">
      <SettingRow title={title} description={describeUpdate(update)} warning={update.problem}>
        <UpdateButton status={update.status} />
      </SettingRow>
    </div>
  );
}

function UpdateButton({ status }: { status: AppUpdate['status'] }) {
  if (status === 'unsupported') return null;
  if (status === 'ready') {
    return (
      <button className="b p" onClick={requestRestart}>
        Restart to update
      </button>
    );
  }
  return (
    <button className="b" disabled={status === 'checking' || status === 'downloading'} onClick={checkForUpdate}>
      Check for updates
    </button>
  );
}

function describeUpdate({ status, newVersion, percent, hasChecked }: AppUpdate): string {
  switch (status) {
    case 'unsupported':
      return 'This copy of Probe does not update itself. Released versions of the Mac app do.';
    case 'checking':
      return 'Looking for a new version…';
    case 'downloading':
      return `Downloading version ${newVersion}, ${percent}%`;
    case 'ready':
      return `Version ${newVersion} is ready. It installs when you restart or quit Probe.`;
    case 'failed':
      return 'The last update did not work.';
    case 'idle':
      return hasChecked ? 'You have the latest version.' : 'Not checked yet.';
  }
}
