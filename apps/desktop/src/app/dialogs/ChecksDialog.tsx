import { useEffect, useRef, useState } from 'react';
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
  const input = useRef<HTMLInputElement>(null);
  const [operation, setOperation] = useState('');
  const isSaving = !!operation;
  const [errorMessage, setErrorMessage] = useState('');
  useEffect(() => {
    if (!isSaving) return;
    function blockDismissal(event: KeyboardEvent) {
      if (event.key === 'Escape' || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k'))
        event.preventDefault();
    }
    window.addEventListener('keydown', blockDismissal, true);
    return () => window.removeEventListener('keydown', blockDismissal, true);
  }, [isSaving]);
  async function save(expectedText: string | null) {
    if (isSaving) return;
    setErrorMessage('');
    input.current?.focus();
    setOperation(expectedText === null ? 'Removing…' : 'Saving…');
    const dialog = ui.get().dialog;
    try {
      updateFinding(await client().call('regression.save', { id, expectedText }));
      if (ui.get().dialog === dialog) closeDialog();
      showToast(expectedText ? 'Saved in the project’s Regression checks.' : 'Check removed.');
    } catch (error) {
      setErrorMessage(messageOf(error));
      setOperation('');
    }
  }
  return (
    <ModalOverlay
      label="Regression check"
      onClose={() => {
        if (!isSaving) closeDialog();
      }}
      maxWidth={500}
      style={DIALOG_STYLE}
    >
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
            ref={input}
            readOnly={isSaving}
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
            operation ? (
              <span role="status">{operation}</span>
            ) : (
              initial && (
                <button type="button" disabled={isSaving} className="b" onClick={() => save(null)}>
                  Remove check
                </button>
              )
            )
          }
        >
          <button type="button" disabled={isSaving} className="b" onClick={closeDialog}>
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

// Keep the current attempt across dialog transitions. On app restart only saved results are known.
interface Batch {
  total: number;
  completed: Map<string, number>;
  pending?: Promise<void>;
  error?: string;
}
const batches = new Map<string, Batch>();

function describeResults(checks: Finding[], batch?: Batch) {
  if (batch?.error) return 'Run incomplete · ' + batch.completed.size + ' of ' + batch.total + ' completed';
  if (batch && batch.completed.size < batch.total)
    return 'Stopped after ' + batch.completed.size + ' of ' + batch.total;
  const completed = checks.filter((row) => row.regression?.lastRun);
  if (!completed.length) return 'Not run yet';
  const passed = completed.filter((row) => row.regression?.lastRun?.status === 'Passed').length;
  const unrun = checks.length - completed.length;
  return `Latest saved results · ${passed} of ${checks.length} passed` + (unrun ? ` · ${unrun} not run` : '');
}

export function ChecksDialog({ projectId }: { projectId: string }) {
  const [checks, setChecks] = useState<Finding[]>([]);
  const [progress, setProgress] = useState('Loading…');
  const [errorMessage, setErrorMessage] = useState('');
  const stopButton = useRef<HTMLButtonElement>(null);
  const batch = batches.get(projectId);
  const project = data.get().projects.find((candidate) => candidate.id === projectId);
  useEffect(() => {
    let active = true;
    const replay = batches.get(projectId)?.pending;
    if (replay) setProgress('Finishing current check…');
    async function load() {
      try {
        await replay;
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
  async function runAll() {
    stopButton.current?.focus();
    setErrorMessage('');
    const dialog = ui.get().dialog;
    const attempt: Batch = { total: checks.length, completed: new Map() };
    batches.set(projectId, attempt);
    for (const [index, finding] of checks.entries()) {
      if (ui.get().dialog !== dialog) return;
      setProgress(`Running ${index + 1} of ${checks.length}`);
      attempt.pending = runOne(finding.id, attempt);
      await attempt.pending;
      delete attempt.pending;
      if (attempt.error) break;
    }
    setProgress('');
  }
  async function runOne(id: string, attempt: Batch) {
    try {
      const result = await client().call('regression.run', { id });
      const verdict = result.regression?.lastRun;
      if (!verdict) throw Error('Replay returned no result.');
      attempt.completed.set(id, verdict.at);
      updateFinding(result);
      setChecks((rows) => rows.map((row) => (row.id === id ? result : row)));
    } catch (error) {
      attempt.error = messageOf(error) || 'Replay failed.';
    }
  }
  const alert = errorMessage || batch?.error;
  const summary = errorMessage ? 'Could not load checks' : checks.length ? describeResults(checks, batch) : '';
  return (
    <ModalOverlay label="Regression checks" onClose={closeDialog} maxWidth={640} style={DIALOG_STYLE}>
      <DialogTitle>Regression checks · {project?.name}</DialogTitle>
      <div style={{ color: 'var(--tx2)' }}>
        Each check repeats the original actions once without AI. Use test data. Replays can change app data.
      </div>
      <div style={{ overflowY: 'auto', minHeight: 0, display: 'grid', gap: 12 }}>
        {alert && (
          <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
            {alert}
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
                aria-label={'Edit ' + finding.title}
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
                  {batch && batch.completed.get(finding.id) !== lastRun.at && 'Earlier result · '}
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
      </div>
      <DialogFooter
        hint={
          <span role="status" style={{ color: alert ? 'var(--warn)' : undefined }}>
            {progress || summary}
          </span>
        }
      >
        <button ref={stopButton} className="b" onClick={closeDialog}>
          {progress.startsWith('Running') ? 'Stop after this check' : 'Close'}
        </button>
        <button className="b p" disabled={!checks.length || !!progress} onClick={runAll}>
          Run all
        </button>
      </DialogFooter>
    </ModalOverlay>
  );
}
