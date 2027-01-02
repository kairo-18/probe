import type { Finding, FixAgentInfo, ReplayAction, Settings, Triage } from '@probe/contract';
import { detectFixAgents } from '../harness/executables.ts';
import type { SessionManager } from '../sessions/session-manager.ts';
import type { Store } from '../storage/store.ts';
import { writeHandoffScript } from '../findings/agent-handoff.ts';
import { openWithSystem } from '../shared/open-with-system.ts';
import type { VerificationQueue } from '../findings/verification-queue.ts';

const MASKED = '[masked]';

/** Records the developer's decision on a finding, and updates the bug count of its session. */
export function triageFinding(store: Store, sessions: SessionManager, findingId: string, triage: Triage) {
  const finding = store.updateFinding(findingId, (current) => {
    current.triage = triage;
  });
  const session = sessions.getSession(finding.sessionId);
  session.bugCount = store.countOpenBugs(session.id);
  // A session that is neither ended nor active here belongs to another engine, which saves it itself.
  if (session.endedAt || sessions.isActive(session.id)) store.saveSession(session);
  return finding;
}

export interface VerifyAgainRequest {
  findingId: string;
  otherUrl?: string;
  /** Replaces masked inputs, in order: the real values were never stored. */
  maskedValues: string[];
}

export function verifyFindingAgain(
  store: Store,
  verifications: VerificationQueue,
  { findingId, otherUrl, maskedValues }: VerifyAgainRequest,
) {
  const prepare = (finding: Finding) => {
    if (finding.verification === 'Verifying') throw Error('This finding is already being verified');
    finding.replays = { planned: store.settings.verifyReplays, completed: 0, reproduced: 0 };
    if (finding.verification === 'Verified') finding.wasVerified = true;
    finding.verification = 'Verifying';
    finding.runsText = `0 of ${finding.replays.planned} replays`;
    finding.verificationNote = null;
    delete finding.replayScreenshot;
    delete finding.shorterSteps;
  };
  const stored = store.get('findings', findingId);
  if (stored.android) throw Error('Verify Android findings with an APK. Use probe verify <id> --apk <file>.');
  const actions = fillMaskedValues(stored, maskedValues);
  // Evaluation variants deliberately replay in parallel without modifying the original.
  const finding = otherUrl ? stored : store.updateFinding(findingId, prepare);
  if (otherUrl) prepare(finding);
  return verifications.verify({ finding, actions, otherUrl });
}

/** Returns new actions, so that the real values never reach the stored finding. */
function fillMaskedValues({ id, repro }: Finding, maskedValues: string[]) {
  const remainingValues = [...maskedValues];
  return repro.actions.map((action): ReplayAction => {
    if (action.do !== 'fill' || action.value !== MASKED) return action;
    const value = remainingValues.shift();
    if (value === undefined)
      throw Error(`This bug types a secret that Probe did not store. Run: probe verify ${id} --value <the secret>`);
    return { ...action, value };
  });
}

export interface SendRequest {
  findingIds: string[];
  agentId: FixAgentInfo['id'];
  prompt: string;
}

/** Opens a coding agent in the project folder with the prompt to fix one or more bugs. */
export async function sendFindingToAgent(
  store: Store,
  dataDir: string,
  { findingIds, agentId, prompt }: SendRequest,
): Promise<Finding[]> {
  if (!findingIds.length) throw Error('Select at least one bug to send.');
  const findings = findingIds.map((id) => store.get('findings', id));
  const { projectId } = store.get('sessions', findings[0]!.sessionId);
  const { path: projectDir } = store.get('projects', projectId);
  if (!projectDir) throw Error('This project has no folder. Edit the project to add one, then send the bug again.');

  const agent = findInstalledAgent(store.settings.harnessPaths, agentId);
  await openWithSystem(writeHandoffScript({ dataDir, projectDir, agent, prompt }));
  const sentAt = Date.now();
  return findings.map((finding) =>
    store.updateFinding(finding.id, (current) => {
      current.sentHistory.push({ agent: agent.label, at: sentAt });
    }),
  );
}

function findInstalledAgent(harnessPaths: Settings['harnessPaths'], agentId: FixAgentInfo['id']) {
  const agent = detectFixAgents(harnessPaths).find((candidate) => candidate.id === agentId);
  if (!agent?.path) throw Error('That coding agent was not found on this computer.');
  return { ...agent, path: agent.path };
}
