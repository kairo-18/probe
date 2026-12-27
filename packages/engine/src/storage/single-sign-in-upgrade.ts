import type { Project, SessionSummary } from '@probe/contract';
import { FIRST_USER_NAME, nextFreeName } from '../shared/sign-in-users.ts';

/**
 * Projects used to have one sign-in, without a name, stored and encrypted under the ID of the project.
 * Rows are translated whenever they are read: an older engine may still be writing to the same database.
 */
type StoredProject = Omit<Project, 'signIns'> & { signIns?: Project['signIns']; signInSavedAt?: number | null };
type StoredSession = SessionSummary & { isSignedIn?: boolean };

/** `signInSavedAt` is only there when an older engine wrote the row last, and is then the newest. */
export function upgradeProject({ signInSavedAt, signIns = [], ...project }: StoredProject): Project {
  if (signInSavedAt === undefined) return { ...project, signIns };
  const others = signIns.filter((user) => user.id !== project.id);
  if (!signInSavedAt) return { ...project, signIns: others };
  const name = signIns.find((user) => user.id === project.id)?.name ?? nextFreeName(others);
  return { ...project, signIns: [{ id: project.id, name, savedAt: signInSavedAt }, ...others] };
}

export function upgradeSession({ isSignedIn, ...session }: StoredSession): SessionSummary {
  if (!isSignedIn) return session;
  const user = { signInAs: FIRST_USER_NAME, signInId: session.projectId };
  return { ...session, testers: session.testers.map((tester) => ({ ...user, ...tester })) };
}
