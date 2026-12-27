import { useEffect, useRef, useState } from 'react';
import { client, messageOf } from '../../api/client.ts';
import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { updateFinding } from '../../state/findings.ts';
import { showToast, ui } from '../../state/ui.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

/** Saves a bug as a regression check: which text tells that the flow works again. */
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
