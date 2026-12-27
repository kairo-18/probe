import type { Finding, Triage } from '@probe/contract';
import { client } from '../api/client.ts';
import { neighbour } from '../lib/select.ts';
import { applyMessage } from './data.ts';
import { data, showError } from './data-store.ts';
import { receiveMessage } from './incoming-messages.ts';
import { selectedFinding, visibleFindings } from './selection.ts';
import { showToast, ui } from './ui.ts';

const TRIAGE_MESSAGES: Record<Triage, string> = {
  accepted: 'Accepted. It is ready to export or send to an agent.',
  dismissed: 'Dismissed. Testers will not report it again.',
  open: 'Moved back to open.',
};

const findingMessage = (finding: Finding) =>
  ({ type: 'finding', sessionId: finding.sessionId, finding, isNew: false }) as const;
export const updateFinding = (finding: Finding): void => receiveMessage(findingMessage(finding));

/** Accepts or dismisses the selected bug and moves on to the next. The same choice again reopens it. */
export function triageSelected(choice: 'accepted' | 'dismissed'): void {
  const finding = selectedFinding();
  if (!finding) return;
  const triage: Triage = finding.triage === choice ? 'open' : choice;
  const nextId = neighbour(visibleFindings(), finding.id);
  void saveTriage(finding, triage);
  ui.set({ selectedFindingId: nextId ?? finding.id });
  showToast(TRIAGE_MESSAGES[triage], { label: 'Undo', run: () => restoreTriage(finding) });
}

function restoreTriage(before: Finding): void {
  const { id, sessionId, triage } = before;
  const latest = data.get().details[sessionId]?.findings.find((finding) => finding.id === id) ?? before;
  void saveTriage(latest, triage);
  if (ui.get().sessionId === sessionId) ui.set({ selectedFindingId: id, findingFilter: triage });
}

/** Shows the choice at once, and takes it back if the engine refuses. */
async function saveTriage(finding: Finding, triage: Triage): Promise<void> {
  data.set((state) => applyMessage(state, findingMessage({ ...finding, triage })));
  try {
    updateFinding(await client().call('finding.triage', { id: finding.id, triage }));
  } catch (error) {
    updateFinding(finding);
    showError(error);
  }
}

export function openSource(finding: Finding): void {
  client().call('finding.openSource', { id: finding.id }).catch(showError);
}

export function verifyAgain(finding: Finding): void {
  client().call('finding.verify', { id: finding.id }).then(updateFinding, showError);
}
