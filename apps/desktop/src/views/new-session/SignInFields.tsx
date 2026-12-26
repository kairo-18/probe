import type { ReactNode } from 'react';
import { Switch } from '../../components/controls.tsx';
import { formatAge } from '../../lib/format.ts';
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

/** For apps behind a sign-in: the user signs in once, and testers and replays start from there. */
export function SignInFields({ formState }: { formState: FormState }) {
  const { window, error } = useStore(signIn, wholeState);
  const projects = useStore(data, (state) => state.projects);
  const project = signInProject(formState, projects);
  return (
    <FormSection title="Sign-in">
      {window !== 'closed' ? (
        <OpenWindow window={window} />
      ) : project?.signInSavedAt ? (
        <SavedSignIn projectId={project.id} savedAt={project.signInSavedAt} isUsed={formState.useSignIn} />
      ) : (
        <Row text="Does the app need a sign-in? Sign in once yourself, also through SSO. Testers start from there.">
          <Action onClick={openSignInWindow}>Sign in…</Action>
        </Row>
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

const OpenWindow = ({ window }: { window: SignInState['window'] }) => (
  <Row
    text={window === 'opening' ? 'Opening a browser window…' : 'Use the browser window to sign in, then save it here.'}
  >
    <Action onClick={cancelSignIn}>Cancel</Action>
    <Action onClick={saveSignIn} isDisabled={window !== 'open'}>
      {window === 'saving' ? 'Saving…' : 'Save sign-in'}
    </Action>
  </Row>
);

function SavedSignIn({ projectId, savedAt, isUsed }: { projectId: string; savedAt: number; isUsed: boolean }) {
  const age = formatAge(savedAt, engineNow());
  const savedText = age === 'now' ? 'Saved just now.' : `Saved ${age} ago.`;
  return (
    <Row
      text={savedText + (isUsed ? ' Testers start signed in and cannot sign out.' : ' Testers start signed out.')}
      control={<Switch isOn={isUsed} label="Start signed in" onToggle={() => editForm({ useSignIn: !isUsed })} />}
    >
      <Action onClick={openSignInWindow}>Sign in again…</Action>
      <Action onClick={() => removeSignIn(projectId)}>Remove</Action>
    </Row>
  );
}

const Row = ({ text, control, children }: { text: string; control?: ReactNode; children: ReactNode }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' }}>
    {control}
    <span style={{ flex: '1 1 240px', color: 'var(--tx2)' }}>{text}</span>
    <span style={{ display: 'flex', gap: 8 }}>{children}</span>
  </div>
);

const Action = (props: { onClick: () => Promise<void>; isDisabled?: boolean; children: ReactNode }) => (
  <button type="button" className="b" disabled={props.isDisabled} onClick={() => void props.onClick()}>
    {props.children}
  </button>
);
