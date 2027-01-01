import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';
import { DeleteSessionDialog } from './DeleteSessionDialog.tsx';
import { FindingTextDialog } from './FindingTextDialog.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { RenameSessionDialog } from './RenameSessionDialog.tsx';
import { SaveCheckDialog } from './SaveCheckDialog.tsx';
import { ScreenshotDialog } from './ScreenshotDialog.tsx';
import { StopDialog } from './StopDialog.tsx';
import { RestartDialog } from './RestartDialog.tsx';

/** The open dialog, if there is one. */
export function Dialogs() {
  const dialog = useStore(ui, (state) => state.dialog);
  switch (dialog?.mode) {
    case undefined:
      return null;
    case 'saveCheck':
      return <SaveCheckDialog id={dialog.id} initial={dialog.expectedText} />;
    case 'project':
      return <ProjectDialog id={dialog.id} />;
    case 'delete':
      return <DeleteSessionDialog id={dialog.id} />;
    case 'rename':
      return <RenameSessionDialog id={dialog.id} />;
    case 'screenshot':
      return <ScreenshotDialog id={dialog.id} />;
    case 'stop':
      return <StopDialog sessionId={dialog.sessionId} testerId={dialog.testerId} />;
    case 'restart':
      return <RestartDialog />;
    case 'agent':
    case 'export':
      return <FindingTextDialog dialog={dialog} />;
  }
}
