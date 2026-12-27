import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { data } from '../../state/data-store.ts';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { useStore } from '../../state/store.ts';
import { stopAll, stopTester } from '../../state/testers.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

/** Not in the design: a stopped tester cannot go on, and Stop is next to Pause. */
export function StopDialog({ sessionId, testerId }: { sessionId: string; testerId?: string }) {
  const session = useStore(data, (state) => state.sessions.find((candidate) => candidate.id === sessionId));
  const tester = session?.testers.find((candidate) => candidate.id === testerId);
  const title = tester ? `Stop ${tester.name}?` : 'Stop all testers?';
  const stop = () => {
    closeDialog();
    if (testerId) stopTester(sessionId, testerId);
    else stopAll(sessionId);
  };
  return (
    <ModalOverlay label={title} onClose={closeDialog} maxWidth={420} style={DIALOG_STYLE}>
      <DialogTitle>{title}</DialogTitle>
      <div style={{ color: 'var(--tx2)' }}>
        A stopped tester cannot continue. Pause instead to pick up later. The recording and the bugs are kept.
      </div>
      <DialogFooter hint="">
        <button data-focus className="b" onClick={closeDialog}>
          Keep running
        </button>
        <button className="b danger" onClick={stop}>
          {tester ? 'Stop ' + tester.name : 'Stop testers'}
        </button>
      </DialogFooter>
    </ModalOverlay>
  );
}
