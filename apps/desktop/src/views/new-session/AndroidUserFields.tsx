import { useState } from 'react';
import { Switch } from '../../components/controls.tsx';
import { type AndroidFormValues, type AndroidUser, listAndroidUsers } from '../../lib/android.ts';
import { formatAge } from '../../lib/format.ts';
import {
  androidSignIn,
  type AndroidSignInState,
  cancelAndroidSignIn,
  openAndroidSignIn,
  removeAndroidUser,
  saveAndroidSignIn,
  testAs,
} from '../../state/android-sign-in.ts';
import { data, engineNow } from '../../state/data-store.ts';
import { useStore } from '../../state/store.ts';
import { FormSection } from './FormSection.tsx';
import { Action, Row } from './SignInRow.tsx';

/** Not in the design: for apps behind a sign-in. Someone signs in once, and every start goes on from there. */
export function AndroidUserFields({ values }: { values: AndroidFormValues }) {
  const { window, userName, error } = useStore(androidSignIn, wholeState);
  const projects = useStore(data, (state) => state.projects);
  const users = listAndroidUsers(projects);
  return (
    <FormSection title="Sign-in" field="signIn">
      {users.map((saved) => (
        <SavedUser
          key={saved.user.id}
          saved={saved}
          isUsed={values.signInId === saved.user.id}
          isWindowOpen={window !== 'closed'}
        />
      ))}
      {window === 'closed' ? (
        <NewUser hasUsers={users.length > 0} />
      ) : (
        <OpenWindow key={userName} window={window} userName={userName} />
      )}
      {error && (
        <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
          {error}
        </div>
      )}
    </FormSection>
  );
}

const wholeState = (state: AndroidSignInState) => state;

function NewUser({ hasUsers }: { hasUsers: boolean }) {
  const [name, setName] = useState('');
  const open = () => openAndroidSignIn(name.trim());
  return (
    <Row
      text={
        hasUsers
          ? 'Add a user for each role. Without one, the app starts signed out.'
          : 'Does the app need a sign-in? Sign in once yourself, with a test account. Probe does not watch, and every replay starts from there.'
      }
    >
      <input
        className="in"
        aria-label="Name of the user"
        placeholder="Name, e.g. Admin"
        value={name}
        maxLength={40}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault(); // it would launch the session
          void open();
        }}
        style={{ width: 150, height: 28 }}
      />
      <Action onClick={open}>{hasUsers ? 'Add user…' : 'Sign in…'}</Action>
    </Row>
  );
}

const WINDOW_TEXT = {
  opening: 'Starting an emulator window. This can take a few minutes.',
  saving:
    'Closing the window and starting the app three times, to see that the sign-in lasts. This takes a few minutes.',
};

function OpenWindow({ window, userName }: { window: 'opening' | 'open' | 'saving'; userName: string }) {
  const [accountText, setAccountText] = useState('');
  const save = () => saveAndroidSignIn(accountText);
  const asUser = userName && ` as ${userName}`;
  return (
    <>
      <Row
        text={
          window === 'open'
            ? `Sign in${asUser} in the emulator window and open the first screen of the app. Then save it here. Probe does not see or record the window.`
            : WINDOW_TEXT[window]
        }
      >
        <Action onClick={cancelAndroidSignIn}>Cancel</Action>
        <Action onClick={save} isDisabled={window !== 'open'}>
          {window === 'saving' ? 'Saving…' : 'Save sign-in'}
        </Action>
      </Row>
      {window !== 'opening' && (
        <label style={{ display: 'grid', gap: 6 }}>
          <span>Text on that screen that names the account, if there is one</span>
          <input
            className="in"
            value={accountText}
            maxLength={100}
            disabled={window === 'saving'}
            autoComplete="off"
            placeholder="Such as ana@example.test"
            onChange={(event) => setAccountText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault(); // it would launch the session
              void save();
            }}
          />
          <span style={{ color: 'var(--tx2)' }}>
            Probe then checks at every start that this account is signed in, and hides the text from recordings and
            models.
          </span>
        </label>
      )}
    </>
  );
}

interface SavedUserProps {
  saved: AndroidUser;
  isUsed: boolean;
  /** One window at a time. */
  isWindowOpen: boolean;
}

function SavedUser({ saved, isUsed, isWindowOpen }: SavedUserProps) {
  const { user, packageName } = saved;
  const age = formatAge(user.savedAt, engineNow());
  return (
    <Row
      control={<Switch isOn={isUsed} label={`Test as ${user.name}`} onToggle={() => testAs(isUsed ? null : user)} />}
      text={
        <>
          <b style={{ fontWeight: 600, color: 'var(--tx)', overflowWrap: 'anywhere' }}>{user.name}</b>{' '}
          <span style={{ overflowWrap: 'anywhere' }}>in {packageName}.</span>{' '}
          {age === 'now' ? 'Saved just now.' : `Saved ${age} ago.`}
          {!user.android?.isAccountChecked && ' Account not checked.'}
        </>
      }
    >
      <Action
        label={`Sign in again as ${user.name}`}
        onClick={() => {
          testAs(user);
          return openAndroidSignIn(user.name);
        }}
        isDisabled={isWindowOpen}
      >
        Sign in again…
      </Action>
      <Action label={`Remove ${user.name}`} onClick={() => removeAndroidUser(saved)} isDisabled={isWindowOpen}>
        Remove
      </Action>
    </Row>
  );
}
