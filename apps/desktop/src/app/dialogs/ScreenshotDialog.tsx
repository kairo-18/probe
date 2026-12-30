import { useEffect } from 'react';
import { FindingScreenshot } from '../../components/FindingScreenshot.tsx';
import { Icon } from '../../components/icons.tsx';
import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { data } from '../../state/data-store.ts';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';

/** The evidence of a bug, as large as the window allows. */
export function ScreenshotDialog({ id }: { id: string }) {
  const sessionId = useStore(ui, (state) => state.sessionId);
  const finding = useStore(data, (state) =>
    state.details[sessionId ?? '']?.findings.find((candidate) => candidate.id === id),
  );
  useEffect(() => {
    if (!finding) closeDialog();
  }, [finding]);
  if (!finding) return null;
  return (
    <ModalOverlay
      label={'Screenshot: ' + finding.title}
      onClose={closeDialog}
      maxWidth={1800}
      style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 8px 8px 16px' }}>
        <b className="e" style={{ flex: 1, fontWeight: 600 }}>
          {finding.title}
        </b>
        <button data-focus className="g" aria-label="Close screenshot" title="Esc" onClick={closeDialog}>
          <Icon name="close" />
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, background: 'var(--well)', padding: 14 }}>
        <FindingScreenshot finding={finding} />
      </div>
    </ModalOverlay>
  );
}
