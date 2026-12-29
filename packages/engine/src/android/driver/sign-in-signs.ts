// Whether the app is still signed in, judged by what its first screen shows. Two starts of the signed-in app and one
// of the app without data say which names and texts mean what, so a developer has nothing to add to the app.
import type { SignInSigns } from '../device.ts';
import { namesAccount } from './account-text.ts';
import { DeviceError } from './device-error.ts';

/** Null for a screen that asks for a password. */
export type FirstScreen = string[] | null;

/** Before the names that only the code of the app uses. They say nothing about who is signed in. */
export const ID_MARK = 'id:';
/** Longer texts are content, not signs. */
const MAX_SIGN = 200;
/** What a person sees changes with the data of the account, but not all of it. A title alone is no proof. */
const MIN_PART = 1 / 4;
const SAME_PART = 1 / 2;
const ONE_START_ONLY =
  'The sign-in worked for one start only. The server may accept each saved token once, so Probe cannot repeat a test with it';

export function findSigns(
  [first, second]: [FirstScreen, FirstScreen],
  signedOut: string[],
  accountText?: string,
): Pick<SignInSigns, 'signedIn' | 'signedOut' | 'accountText'> {
  if (!first)
    throw new DeviceError('The app asks for a password when it starts again, so Probe cannot use this sign-in');
  if (!second) throw new DeviceError(ONE_START_ONLY);
  if (accountText && ![first, second].every((texts) => names(texts, accountText)))
    throw new DeviceError('The first screen of the app does not show that account text');
  const isNew = (text: string) => isSign(text) && !signedOut.includes(text);
  const signs = {
    signedIn: first.filter((text) => isNew(text) && second.includes(text)),
    signedOut: signedOut.filter((text) => isSign(text) && !first.includes(text) && !second.includes(text)),
  };
  // Two starts moments apart show nearly the same, unless the second one was turned away.
  if (signs.signedIn.length < first.filter(isNew).length * SAME_PART) throw new DeviceError(ONE_START_ONLY);
  if (signs.signedIn.length === 0) {
    throw new DeviceError(
      'The app starts with the same screen signed in and signed out, so Probe could not tell when the sign-in has ended',
    );
  }
  return { ...signs, ...(accountText ? { accountText } : {}) };
}

export function isSignedIn(shown: FirstScreen, { signedIn, signedOut, accountText }: SignInSigns) {
  if (!shown || (accountText && !names(shown, accountText))) return false;
  if (signedOut.some((sign) => shown.includes(sign))) return false;
  return signedIn.filter((sign) => shown.includes(sign)).length >= signedIn.length * MIN_PART;
}

/** Android's own names are on every screen. */
const isSign = (text: string) => text.length <= MAX_SIGN && !text.startsWith(`${ID_MARK}android:id/`);
const names = (texts: string[], accountText: string) =>
  texts.some((text) => !text.startsWith(ID_MARK) && namesAccount(text, accountText));
