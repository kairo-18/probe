import { useRef, useState } from 'react';
import type { ExportFormat } from '@probe/contract';
import { SegmentedControl } from '../../components/controls.tsx';
import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { isAndroidSession } from '../../lib/android.ts';
import { data } from '../../state/data-store.ts';
import { chooseExportFormat, closeDialog, confirmDialog } from '../../state/finding-dialogs.ts';
import { currentSession } from '../../state/selection.ts';
import { useStore } from '../../state/store.ts';
import { type Dialog, ui } from '../../state/ui.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

const EXPORT_FORMATS: ExportFormat[] = ['Markdown', 'JSON', 'Playwright stub'];
/** Playwright drives browsers. */
const ANDROID_EXPORT_FORMATS: ExportFormat[] = ['Markdown', 'JSON'];

type TextDialog = Extract<Dialog, { mode: 'agent' | 'export' }>;

/** Text about bugs, to edit before it is copied or sent to a coding agent. */
export function FindingTextDialog({ dialog }: { dialog: TextDialog }) {
  const { ids, choice, text } = dialog;
  const isForAgent = dialog.mode === 'agent';
  const session = currentSession();
  const formats = session && isAndroidSession(session) ? ANDROID_EXPORT_FORMATS : EXPORT_FORMATS;
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [isConfirming, setConfirming] = useState(false);
  const fixAgents = useStore(data, (state) => state.fixAgents);
  const installedAgents = fixAgents.filter((agent) => agent.path);
  const agentName = installedAgents.find((agent) => agent.id === choice)?.label;

  const title = isForAgent ? 'Send to a coding agent' : ids.length === 1 ? 'Export bug' : `Export ${ids.length} bugs`;
  const confirmLabel = isForAgent ? 'Send' + (agentName ? ' to ' + agentName : '') : 'Copy ' + choice;
  const canConfirm = !isConfirming && text !== null && (!isForAgent || !!agentName);
  const confirm = async () => {
    setConfirming(true);
    await confirmDialog(fieldRef.current);
    setConfirming(false);
  };
  return (
    <ModalOverlay label={title} onClose={closeDialog} maxWidth={640} style={DIALOG_STYLE}>
      <DialogTitle>{title}</DialogTitle>
      {!isForAgent && (
        <SegmentedControl
          label="Format"
          padding="0 10px"
          value={choice}
          onSelect={(format) => chooseExportFormat(format as ExportFormat)}
          options={formats.map((format) => ({ id: format as string, label: format }))}
        />
      )}
      {isForAgent && installedAgents.length > 0 && (
        <SegmentedControl
          label="Agent"
          padding="0 10px"
          value={choice}
          onSelect={(agentId) => ui.set({ dialog: { ...dialog, choice: agentId } })}
          options={installedAgents.map((agent) => ({ id: agent.id as string, label: agent.label }))}
        />
      )}
      {isForAgent && !installedAgents.length && (
        <div style={{ color: 'var(--warn)' }}>
          No coding agent was found on your PATH. Install Claude Code, Codex CLI, OpenCode or PI, or export the bug
          instead.
        </div>
      )}
      <label>
        <span className="sr">{isForAgent ? 'Prompt for the agent' : 'Export text'}</span>
        <textarea
          ref={fieldRef}
          data-focus
          className="in m"
          rows={15}
          value={text ?? ''}
          aria-busy={text === null}
          onChange={(event) => ui.set({ dialog: { ...dialog, text: event.target.value } })}
          style={{ height: 'auto', padding: '11px 12px', lineHeight: 1.6, resize: 'vertical', display: 'block' }}
        />
      </label>
      <DialogFooter hint={isForAgent ? <AgentSessionHint /> : 'Links to recordings open in Probe on this computer.'}>
        <button className="b" onClick={closeDialog}>
          Cancel
        </button>
        <button className="b p" disabled={!canConfirm} onClick={() => void confirm()}>
          {confirmLabel}
        </button>
      </DialogFooter>
    </ModalOverlay>
  );
}

function AgentSessionHint() {
  const folder = useStore(data, ({ projects }) => {
    const projectId = currentSession()?.projectId;
    return projects.find((project) => project.id === projectId)?.path;
  });
  return folder
    ? 'Opens a new agent session in ' + folder + '.'
    : 'Opens a new agent session. This target has no project folder.';
}
