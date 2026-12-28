import { type ReactNode, useState } from 'react';
import type { SignInUser } from '@probe/contract';
import { Switch } from '../../components/controls.tsx';
import { formatAge, plural } from '../../lib/format.ts';
import { data, engineNow } from '../../state/data-store.ts';
import { editForm, type FormState, signInProject } from '../../state/form.ts';
import {
  cancelSignIn,
  openSignInWindow,
  removeSignIn,
  saveSignIn,
  signIn,
  type SignInState,
} from '../../state/sign-in.ts';
import { useStore } from '../../state/store.ts';
import { FormSection } from './FormSection.tsx';

/** For apps behind a sign-in: each user signs in once, and testers and replays start from there. */
export function SignInFields({ formState }: { formState: FormState }) {
  const { window, userName, error } = useStore(signIn, wholeState);
  const projects = useStore(data, (state) => state.projects);
  const project = signInProject(formState, projects);
  const customTesters = formState.customTesters;
  return (
    <FormSection title="Sign-in" field="signIn">
      {project?.signIns.map((user) => (
        <SavedUser
          key={user.id}
          projectId={project.id}
          user={user}
          unusedUserIds={formState.unusedUserIds}
          customAssignedCount={
            customTesters ? customTesters.filter((tester) => tester.signInAs === user.name).length : null
          }
          isWindowOpen={window !== 'closed'}
        />
      ))}
      {window === 'closed' ? (
        <NewUser hasUsers={!!project?.signIns.length} isCustomRoster={!!customTesters} />
      ) : (
        <OpenWindow window={window} userName={userName} />
      )}
      {error && (
        <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
          {error}
        </div>
      )}
    </FormSection>
  );
}

const wholeState = (state: SignInState) => state;

function NewUser({ hasUsers, isCustomRoster }: { hasUsers: boolean; isCustomRoster: boolean }) {
  const [name, setName] = useState('');
  const open = () => openSignInWindow(name.trim());
  return (
    <Row
      text={
        isCustomRoster
          ? 'Add a saved user, then assign it to individual testers below.'
          : hasUsers
            ? 'Add a user for each role. Testers take turns and work at the same time.'
            : 'Does the app need a sign-in? Sign in once yourself, also through SSO. Testers start from there.'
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

const OpenWindow = ({ window, userName }: { window: SignInState['window']; userName: string }) => (
  <Row
    text={
      window === 'opening'
        ? 'Opening a browser window…'
        : `Use the browser window to sign in or sign up${userName && ` as ${userName}`}, then save it here.`
    }
  >
    <Action onClick={cancelSignIn}>Cancel</Action>
    <Action onClick={saveSignIn} isDisabled={window !== 'open'}>
      {window === 'saving' ? 'Saving…' : 'Save sign-in'}
    </Action>
  </Row>
);

interface SavedUserProps {
  projectId: string;
  user: SignInUser;
  unusedUserIds: string[];
  /** Non-null when custom testers are active: shows how many custom testers use this account. */
  customAssignedCount: number | null;
  /** One window at a time. */
  isWindowOpen: boolean;
}

function SavedUser({ projectId, user, unusedUserIds, customAssignedCount, isWindowOpen }: SavedUserProps) {
  const { id, name, savedAt } = user;
  const isUsed = !unusedUserIds.includes(id);
  const age = formatAge(savedAt, engineNow());
  const toggle = () =>
    editForm({ unusedUserIds: isUsed ? [...unusedUserIds, id] : unusedUserIds.filter((other) => other !== id) });
  const usageNote =
    customAssignedCount !== null
      ? customAssignedCount > 0
        ? ` Assigned to ${plural(customAssignedCount, 'tester')}.`
        : ' Not assigned.'
      : !isUsed
        ? ' Not used.'
        : '';
  return (
    <Row
      text={
        <>
          <b style={{ fontWeight: 600, color: 'var(--tx)', overflowWrap: 'anywhere' }}>{name}</b>{' '}
          {age === 'now' ? 'Saved just now.' : `Saved ${age} ago.`}
          {usageNote}
        </>
      }
      control={
        customAssignedCount === null ? <Switch isOn={isUsed} label={`Test as ${name}`} onToggle={toggle} /> : undefined
      }
    >
      <Action label={`Sign in again as ${name}`} onClick={() => openSignInWindow(name)} isDisabled={isWindowOpen}>
        Sign in again…
      </Action>
      <Action label={`Remove ${name}`} onClick={() => removeSignIn(projectId, id)}>
        Remove
      </Action>
    </Row>
  );
}

const Row = ({ text, control, children }: { text: ReactNode; control?: ReactNode; children: ReactNode }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' }}>
    {control}
    <span style={{ flex: '1 1 240px', color: 'var(--tx2)' }}>{text}</span>
    <span style={{ display: 'flex', gap: 8 }}>{children}</span>
  </div>
);

const Action = (props: {
  onClick: () => Promise<void>;
  isDisabled?: boolean;
  /** When the text alone does not say to which user it belongs. */
  label?: string;
  children: ReactNode;
}) => (
  <button
    type="button"
    className="b"
    aria-label={props.label}
    disabled={props.isDisabled}
    onClick={() => void props.onClick()}
  >
    {props.children}
  </button>
);
