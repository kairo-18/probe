import type { Regression } from '@probe/contract';
import { SecretMask } from '../safety/secret-mask.ts';
import { isElectronAddress } from '../electron/electron-address.ts';
import type { Store } from '../storage/store.ts';
import type { RpcServices } from './rpc-handlers.ts';

export function saveRegression(store: Store, id: string, expectedText: string | null) {
  return store.updateFinding(id, (finding) => {
    if (expectedText === null) {
      delete finding.regression;
      return;
    }
    if (!finding.wasVerified && finding.verification !== 'Verified')
      throw Error('Verify this bug before saving a check.');
    if (new SecretMask().maskText(expectedText) !== expectedText) throw Error('Choose text without secrets.');
    if (JSON.stringify(finding.repro).includes('[masked]'))
      throw Error('This replay needs masked values. Record a new session using a saved sign-in.');
    if (finding.regression?.expectedText !== expectedText) finding.regression = { expectedText };
  });
}

function isSameTarget(projectUrl: string, sessionUrl: string) {
  if (isElectronAddress(projectUrl)) return projectUrl === sessionUrl;
  return new URL(projectUrl).origin === new URL(sessionUrl).origin;
}

export async function runRegression({ store, verifications, shutdown }: RpcServices, id: string) {
  const finding = store.get('findings', id);
  const saved = finding.regression;
  if (!saved) throw Error('This check is no longer saved.');
  const regression = { expectedText: saved.expectedText, passed: false };
  finding.replays = { planned: 1, completed: 0, reproduced: 0 };
  finding.verificationNote = null;
  let note = '';
  try {
    const session = store.get('sessions', finding.sessionId);
    const project = store.get('projects', session.projectId);
    if (!isSameTarget(project.url, session.targetUrl)) throw Error('Project address changed. Record a new check.');
    const result = await verifications.verify({ finding, actions: finding.repro.actions, regression });
    if (!regression.passed) note = result.verificationNote ?? '';
  } catch (error) {
    regression.passed = false;
    const message = error instanceof Error ? error.message : String(error);
    note = new SecretMask().maskText(message).split('\n')[0]!.slice(0, 250);
  }
  shutdown.throwIfAborted();
  return store.updateFinding(id, (current) => {
    const check = current.regression;
    if (check?.expectedText !== saved.expectedText) throw Error('Check changed during replay.');
    let status: NonNullable<Regression['lastRun']>['status'] = 'Needs review';
    const checkedAt = Date.now();
    if (finding.replays.reproduced) status = check.passedAt ? 'Returned' : 'Bug present';
    else if (regression.passed && finding.verification !== 'Interrupted') {
      status = 'Passed';
      check.passedAt = checkedAt;
    }
    check.lastRun = { at: checkedAt, status, note: note.replace(/^(?:Error: )+/, '') };
  });
}
