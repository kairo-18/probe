import { ChecksDialog, SaveCheckDialog } from './ChecksDialog.tsx';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';
import { DeleteSessionDialog } from './DeleteSessionDialog.tsx';
import { FindingTextDialog } from './FindingTextDialog.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';

/** The open dialog, if there is one. */
export function Dialogs() {
  const dialog = useStore(ui, (state) => state.dialog);
  switch (dialog?.mode) {
    case undefined:
      return null;
    case 'checks':
      return <ChecksDialog key={dialog.id} projectId={dialog.id} />;
    case 'saveCheck':
      return <SaveCheckDialog id={dialog.id} initial={dialog.expectedText} />;
    case 'project':
      return <ProjectDialog id={dialog.id} />;
    case 'delete':
      return <DeleteSessionDialog id={dialog.id} />;
    case 'agent':
    case 'export':
      return <FindingTextDialog dialog={dialog} />;
  }
}
