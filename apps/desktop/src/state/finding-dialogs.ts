import type { ExportFormat, Finding } from '@probe/contract';
import { client } from '../api/client.ts';
import { copyText } from '../bridge.ts';
import { bySeverity } from '../lib/select.ts';
import { data, showError } from './data-store.ts';
import { updateFinding } from './findings.ts';
import { pause } from './player.ts';
import { currentDetail } from './selection.ts';
import { type Dialog, showToast, ui } from './ui.ts';

type ExportDialog = Extract<Dialog, { mode: 'export' }>;
type AgentDialog = Extract<Dialog, { mode: 'agent' }>;

let dialogRequestId = 0;

export function closeDialog() {
  dialogRequestId++;
  ui.set({ palette: null, dialog: null });
}
function closeWithError(requestId: number, error: unknown): void {
  if (requestId !== dialogRequestId) return;
  closeDialog();
  showError(error);
}

// ---------- export ----------
export function openExportDialog(ids: string[]): void {
  if (!ids.length) {
    showToast('There are no bugs to export yet.');
    return;
  }
  pause();
  ui.set({ dialog: { mode: 'export', ids, choice: 'Markdown', text: null } });
  chooseExportFormat('Markdown');
}

export function exportAll(): void {
  const findings = bySeverity(currentDetail()?.findings ?? []).filter((finding) => finding.triage !== 'dismissed');
  openExportDialog(findings.map((finding) => finding.id));
}

export function chooseExportFormat(format: ExportFormat): void {
  const { dialog } = ui.get();
  if (dialog?.mode !== 'export') return;
  const requestId = ++dialogRequestId;
  ui.set({ dialog: { ...dialog, choice: format, text: null } });
  client()
    .call('finding.export', { ids: dialog.ids, format })
    .then(
      ({ text }) => showExportText(requestId, format, text),
      (error: unknown) => closeWithError(requestId, error),
    );
}

/** Ignores the answer when another format was chosen, or the dialog closed, in the meantime. */
function showExportText(requestId: number, format: ExportFormat, text: string): void {
  if (requestId !== dialogRequestId) return;
  ui.set(({ dialog }) =>
    dialog?.mode === 'export' && dialog.choice === format ? { dialog: { ...dialog, text } } : {},
  );
}

// ---------- send to a coding agent ----------
export function openAgentDialog(finding: Finding): void {
  pause();
  const requestId = ++dialogRequestId;
  const { fixAgents, settings } = data.get();
  const installed = fixAgents.filter((agent) => agent.path);
  const preselected = installed.find((agent) => agent.id === settings.fixAgent) ?? installed[0];
  ui.set({ dialog: { mode: 'agent', ids: [finding.id], choice: preselected?.id ?? '', text: null } });
  client()
    .call('finding.agentPrompt', { id: finding.id })
    .then(
      ({ text }) => showAgentPrompt(requestId, text),
      (error: unknown) => closeWithError(requestId, error),
    );
}

/** Never replaces text that the user already edits. */
function showAgentPrompt(requestId: number, text: string): void {
  if (requestId !== dialogRequestId) return;
  ui.set(({ dialog }) => (dialog?.mode === 'agent' && dialog.text === null ? { dialog: { ...dialog, text } } : {}));
}

// ---------- confirm ----------
export async function confirmDialog(field: HTMLTextAreaElement | null): Promise<void> {
  const { dialog } = ui.get();
  if (dialog?.mode === 'export') await copyExport(dialog, field);
  if (dialog?.mode === 'agent') await sendToAgent(dialog);
}

async function copyExport({ text, choice }: ExportDialog, field: HTMLTextAreaElement | null): Promise<void> {
  const isCopied = await copyText(text ?? '', field);
  closeDialog();
  showToast(
    isCopied
      ? 'Copied ' + choice + ' to the clipboard.'
      : 'The clipboard is blocked here. Select the text and copy it.',
  );
}

async function sendToAgent({ ids, choice, text }: AgentDialog): Promise<void> {
  const agent = data.get().fixAgents.find((candidate) => candidate.id === choice);
  if (!agent) return;
  try {
    const finding = await client().call('finding.send', { id: ids[0]!, agent: agent.id, prompt: text ?? '' });
    updateFinding(finding);
    ui.set({ dialog: null, findingFilter: 'accepted', selectedFindingId: finding.id });
    showToast('Sent to ' + agent.label + '. Verify the bug again when the fix lands.');
  } catch (error) {
    showError(error);
  }
}
