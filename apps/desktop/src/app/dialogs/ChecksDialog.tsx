import { useEffect, useState } from 'react';
import type { Finding } from '@probe/contract';
import { client, messageOf } from '../../api/client.ts';
import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { data } from '../../state/data-store.ts';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { updateFinding } from '../../state/findings.ts';
import { showToast, ui } from '../../state/ui.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

export function SaveCheckDialog({ id, initial }: { id: string; initial: string }) {
  const [text, setText] = useState(initial);
  const [isSaving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  async function save(expectedText: string | null) {
    if (isSaving) return;
    setErrorMessage('');
    setSaving(true);
    const dialog = ui.get().dialog;
    try {
      updateFinding(await client().call('regression.save', { id, expectedText }));
      if (ui.get().dialog === dialog) closeDialog();
      showToast(expectedText ? 'Saved in the project’s Regression checks.' : 'Check removed.');
    } catch (error) {
      setErrorMessage(messageOf(error));
      setSaving(false);
    }
  }
  return (
    <ModalOverlay label="Regression check" onClose={closeDialog} maxWidth={500} style={DIALOG_STYLE}>
      <DialogTitle>Regression check</DialogTitle>
      <form
        style={{ display: 'contents' }}
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) void save(text.trim());
        }}
      >
        <label className="lb">
          Exact text visible after the fix
          <input
            disabled={isSaving}
            data-focus
            className="in"
            value={text}
            maxLength={300}
            placeholder="Total $60"
            onChange={(event) => {
              setErrorMessage('');
              setText(event.target.value);
            }}
          />
        </label>
        <div style={{ color: 'var(--tx2)' }}>
          Choose a stable result unique to the corrected flow. Don’t include secrets. A pass requires this text and no
          reproduction of the original bug.
        </div>
        {initial && text.trim() !== initial && <div>Changing the expected text resets the previous result.</div>}
        {errorMessage && (
          <div role="alert" style={{ color: 'var(--warn)' }}>
            {errorMessage}
          </div>
        )}
        <DialogFooter
          hint={
            initial && (
              <button type="button" disabled={isSaving} className="b" onClick={() => save(null)}>
                Remove check
              </button>
            )
          }
        >
          <button type="button" className="b" onClick={closeDialog}>
            Cancel
          </button>
          <button className="b p" type="submit" disabled={isSaving || !text.trim()}>
            Save check
          </button>
        </DialogFooter>
      </form>
    </ModalOverlay>
  );
}

// Reopening a stopped batch must wait for its final replay before reading results.
const pending = new Map<string, Promise<Finding>>();

export function ChecksDialog({ projectId }: { projectId: string }) {
  const [checks, setChecks] = useState<Finding[]>([]);
  const [progress, setProgress] = useState('Loading…');
  const [errorMessage, setErrorMessage] = useState('');
  const project = data.get().projects.find((candidate) => candidate.id === projectId);
  useEffect(() => {
    let active = true;
    const replay = pending.get(projectId);
    if (replay) setProgress('Finishing current check…');
    async function load() {
      try {
        await replay?.catch((error: unknown) => {
          if (active) setErrorMessage('Previous run incomplete. ' + messageOf(error));
        });
        if (!active) return;
        const rows = await client().call('regression.list', { projectId });
        if (active) setChecks(rows);
      } catch (error) {
        if (active) setErrorMessage(messageOf(error));
      } finally {
        if (active) setProgress('');
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [projectId]);
  const completed = checks.filter((row) => row.regression?.lastRun);
  const passed = completed.filter((row) => row.regression?.lastRun?.status === 'Passed').length;
  const unrun = checks.length - completed.length;
  const summary = completed.length
    ? `${passed} of ${checks.length} passed` + (unrun ? ` · ${unrun} not run` : '')
    : 'Not run yet';
  async function runAll() {
    setErrorMessage('');
    const dialog = ui.get().dialog;
    for (const [index, finding] of checks.entries()) {
      if (ui.get().dialog !== dialog) return;
      setProgress('Running ' + (index + 1) + ' of ' + checks.length);
      try {
        const replay = client().call('regression.run', { id: finding.id });
        pending.set(projectId, replay);
        const result = await replay;
        updateFinding(result);
        setChecks((rows) => rows.map((row) => (row.id === result.id ? result : row)));
      } catch (error) {
        setErrorMessage('Run incomplete. Results below may be from an earlier run. ' + messageOf(error));
        break;
      } finally {
        pending.delete(projectId);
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
            style={{
              display: 'flow-root',
              borderTop: '1px solid var(--line)',
              paddingTop: 12,
              overflowWrap: 'anywhere',
            }}
          >
            <button
              className="b"
              style={{ float: 'right' }}
              disabled={!!progress}
              onClick={() => ui.set({ dialog: { mode: 'saveCheck', projectId, id: finding.id, expectedText } })}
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
      <DialogFooter hint={<span role="status">{progress || (!errorMessage && checks.length > 0 ? summary : '')}</span>}>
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
