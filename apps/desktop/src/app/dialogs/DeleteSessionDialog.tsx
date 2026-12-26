import { client } from '../../api/client.ts';
import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { data, showError } from '../../state/data-store.ts';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { useStore } from '../../state/store.ts';
import { showToast } from '../../state/ui.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

export function DeleteSessionDialog({ id }: { id: string }) {
  const session = useStore(data, (state) => state.sessions.find((candidate) => candidate.id === id));
  const deleteSession = () =>
    void client()
      .call('session.remove', { id })
      .then(() => showToast('Session deleted.'), showError)
      .finally(closeDialog);
  return (
    <ModalOverlay label="Delete session" onClose={closeDialog} maxWidth={440} style={DIALOG_STYLE}>
      <DialogTitle>Delete this session?</DialogTitle>
      <div style={{ color: 'var(--tx2)', overflowWrap: 'anywhere' }}>
        “{session?.name}” is removed with its recording and {session?.bugCount ? 'its bugs' : 'its history'}. This
        cannot be undone.
      </div>
      <DialogFooter hint="">
        <button data-focus className="b" onClick={closeDialog}>
          Cancel
        </button>
        <button className="b p" onClick={() => deleteSession()}>
          Delete session
        </button>
      </DialogFooter>
    </ModalOverlay>
  );
}
