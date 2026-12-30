import { type FormEvent, useEffect, useState } from 'react';
import type { SessionSummary } from '@probe/contract';
import { client, messageOf } from '../../api/client.ts';
import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { data } from '../../state/data-store.ts';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { receiveMessage } from '../../state/incoming-messages.ts';
import { useStore } from '../../state/store.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

const MAX_NAME_LENGTH = 80;

export function RenameSessionDialog({ id }: { id: string }) {
  const session = useStore(data, (state) => state.sessions.find((candidate) => candidate.id === id));
  useEffect(() => {
    if (!session) closeDialog();
  }, [session]);
  return session ? <RenameForm session={session} /> : null;
}

function RenameForm({ session }: { session: SessionSummary }) {
  const [name, setName] = useState(session.name);
  const [error, setError] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    client()
      .call('session.rename', { id: session.id, name: name.trim() })
      .then(
        (renamed) => {
          receiveMessage({ type: 'session', session: renamed });
          closeDialog();
        },
        (failure: unknown) => setError(messageOf(failure)),
      );
  };
  return (
    <ModalOverlay label="Rename session" onClose={closeDialog} maxWidth={440} style={DIALOG_STYLE}>
      <DialogTitle>Rename session</DialogTitle>
      <form onSubmit={save} style={{ display: 'contents' }}>
        <label className="lb">
          Session name
          <input
            data-focus
            className="in"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {error && (
          <div role="alert" style={{ color: 'var(--warn)' }}>
            {error}
          </div>
        )}
        <DialogFooter hint="">
          <button type="button" className="b" onClick={closeDialog}>
            Cancel
          </button>
          <button className="b p" type="submit" disabled={!name.trim()}>
            Rename
          </button>
        </DialogFooter>
      </form>
    </ModalOverlay>
  );
}
