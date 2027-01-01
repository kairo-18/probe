import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { restartToUpdate } from '../../state/app-update.ts';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

export function RestartDialog() {
  const restart = () => {
    closeDialog();
    restartToUpdate();
  };
  return (
    <ModalOverlay label="Restart to update" onClose={closeDialog} maxWidth={440} style={DIALOG_STYLE}>
      <DialogTitle>Stop the testers and restart?</DialogTitle>
      <div style={{ color: 'var(--tx2)' }}>
        A session is still active. Restarting ends it, and keeps what was recorded and found so far. If you wait, the
        update installs when you quit Probe.
      </div>
      <DialogFooter hint="">
        <button data-focus className="b" onClick={closeDialog}>
          Later
        </button>
        <button className="b p" onClick={restart}>
          Stop and restart
        </button>
      </DialogFooter>
    </ModalOverlay>
  );
}
