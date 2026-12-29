// A sign-in server that exists only in memory, with a clock of its own. Access tokens end, and a refresh token either
// works again or, as RFC 9700 describes, is taken for stolen when it comes back.
import { randomBytes } from 'node:crypto';

export const ACCESS_LIFETIME_MS = 60_000;

export interface Session {
  user: string;
  accessToken: string;
  refreshToken: string;
  issuedAtMs: number;
}

export class SimulatedServer {
  nowMs = 0;
  #isRotating: boolean;
  #usedRefreshTokens = new Set<string>();
  #passwords = new Map<string, string>();
  #revokedUsers = new Set<string>();

  constructor({ isRotating }: { isRotating: boolean }) {
    this.#isRotating = isRotating;
  }

  addUser(user: string, password: string) {
    this.#passwords.set(user, password);
  }

  signIn(user: string, password: string): Session | null {
    return this.#passwords.get(user) === password ? this.#issue(user) : null;
  }

  /** What an app does on start: use the access token, or get a new one. Null means signed out. */
  open(session: Session): Session | null {
    if (this.#revokedUsers.has(session.user)) return null;
    if (this.nowMs - session.issuedAtMs <= ACCESS_LIFETIME_MS) return session;
    if (this.#isRotating && this.#usedRefreshTokens.has(session.refreshToken)) {
      this.#revokedUsers.add(session.user);
      return null;
    }
    this.#usedRefreshTokens.add(session.refreshToken);
    return this.#issue(session.user);
  }

  #issue(user: string): Session {
    const [accessToken, refreshToken] = [randomBytes(16).toString('hex'), randomBytes(16).toString('hex')];
    return { user, accessToken, refreshToken, issuedAtMs: this.nowMs };
  }
}
