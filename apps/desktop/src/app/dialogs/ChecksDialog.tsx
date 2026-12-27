import { useEffect, useState } from 'react';
import type { Finding } from '@probe/contract';
import { client } from '../../api/client.ts';
import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { data, showError } from '../../state/data-store.ts';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { updateFinding } from '../../state/findings.ts';
import { showToast, ui } from '../../state/ui.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

export function SaveCheckDialog({ id, initial }: { id: string; initial: string }) {
  const [text, setText] = useState(initial);
  async function save(expectedText: string | null) {
    try {
      updateFinding(await client().call('regression.save', { id, expectedText }));
      closeDialog();
      showToast(expectedText ? 'Saved in the project’s Regression checks.' : 'Check removed.');
    } catch (error) {
      showError(error);
    }
  }
  return (
    <ModalOverlay label="Regression check" onClose={closeDialog} maxWidth={500} style={DIALOG_STYLE}>
      <DialogTitle>Regression check</DialogTitle>
      <label className="lb">
        Exact text visible after the fix
        <input
          data-focus
          className="in"
          value={text}
          maxLength={300}
          placeholder="Total $60"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div style={{ color: 'var(--tx2)' }}>
        Choose a stable result unique to the corrected flow. Don’t include secrets. A pass requires this text and no
        reproduction of the original bug.
      </div>
      {initial && text.trim() !== initial && <div>Changing the expected text resets the previous result.</div>}
      <DialogFooter
        hint={
          initial && (
            <button className="b" onClick={() => save(null)}>
              Remove check
            </button>
          )
        }
      >
        <button className="b" onClick={closeDialog}>
          Cancel
        </button>
        <button className="b p" disabled={!text.trim()} onClick={() => save(text.trim())}>
          Save check
        </button>
      </DialogFooter>
    </ModalOverlay>
  );
}

export function ChecksDialog({ projectId }: { projectId: string }) {
  const [checks, setChecks] = useState<Finding[]>([]);
  const [progress, setProgress] = useState('Loading…');
  const [errorMessage, setErrorMessage] = useState('');
  const project = data.get().projects.find((candidate) => candidate.id === projectId);
  useEffect(() => {
    client()
      .call('regression.list', { projectId })
      .then(setChecks, (error) => setErrorMessage(String(error)))
      .finally(() => setProgress(''));
  }, [projectId]);
  async function runAll() {
    setErrorMessage('');
    const dialog = ui.get().dialog;
    for (const [index, finding] of checks.entries()) {
      if (ui.get().dialog !== dialog) return;
      setProgress('Running ' + (index + 1) + ' of ' + checks.length);
      try {
        const result = await client().call('regression.run', { id: finding.id });
        updateFinding(result);
        setChecks((rows) => rows.map((row) => (row.id === result.id ? result : row)));
      } catch (error) {
        setErrorMessage('Run incomplete. Results below may be from an earlier run. ' + String(error));
        break;
      }
    }
    setProgress('');
  }
  return (
    <ModalOverlay label="Regression checks" onClose={closeDialog} maxWidth={640} style={DIALOG_STYLE}>
      <DialogTitle>Regression checks · {project?.name}</DialogTitle>
      <div style={{ color: 'var(--tx2)' }}>
        Each check repeats the original actions once without AI. Use test data. Replays can change app data.
      </div>
      {errorMessage && (
        <div role="alert" style={{ color: 'var(--warn)' }}>
          {errorMessage}
        </div>
      )}
      {!errorMessage && !checks.length && !progress && (
        <div>Open a verified finding and choose “Save regression check” to get started.</div>
      )}
      {checks.map((finding) => {
        const { expectedText, lastRun } = finding.regression!;
        return (
          <div
            key={finding.id}
            style={{ borderTop: '1px solid var(--line)', paddingTop: 12, overflowWrap: 'anywhere' }}
          >
            <button
              className="b"
              style={{ float: 'right' }}
              disabled={!!progress}
              onClick={() => ui.set({ dialog: { mode: 'saveCheck', id: finding.id, expectedText } })}
            >
              Edit
            </button>
            <strong>{finding.title}</strong>
            <div style={{ color: 'var(--tx2)' }}>
              {data.get().sessions.find((session) => session.id === finding.sessionId)?.targetUrl} · Expect “
              {expectedText}”
            </div>
            {lastRun ? (
              <>
                <strong style={{ color: lastRun.status === 'Passed' ? 'var(--tx)' : 'var(--warn)' }}>
                  {lastRun.status}
                </strong>{' '}
                · {new Date(lastRun.at).toLocaleString()} {lastRun.note}
              </>
            ) : (
              'Not run'
            )}
          </div>
        );
      })}
      <DialogFooter
        hint={
          <span role="status">
            {progress ||
              (!errorMessage && checks.length
                ? checks.filter((row) => row.regression?.lastRun?.status === 'Passed').length +
                  ' of ' +
                  checks.length +
                  ' passed'
                : '')}
          </span>
        }
      >
        <button className="b" onClick={closeDialog}>
          {progress.startsWith('Running') ? 'Stop after this check' : 'Close'}
        </button>
        <button className="b p" disabled={!checks.length || !!progress} onClick={runAll}>
          Run all
        </button>
      </DialogFooter>
    </ModalOverlay>
  );
}
