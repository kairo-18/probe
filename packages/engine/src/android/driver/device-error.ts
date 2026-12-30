/** The message is shown as it is, so it never holds a path, app text or a tool's own words. */
export class DeviceError extends Error {}

/** The screen may only be changing. Reading again can help. */
export class ScreenNotReady extends DeviceError {}

/** Nothing on it was read. */
export class AsksForPassword extends DeviceError {
  constructor() {
    super('This screen asks for a password. Probe does not read it');
  }
}

/** Only the text of an error leaves the worker, so the engine knows these by it. */
export const APP_ENDED = 'The app closed or crashed';
/** No fault of the app: Android does this to every app that is using a service at that moment. */
export const ENDED_BY_ANDROID = 'Android ended the app, because a service that it was using started anew';
export const isAppGone = (reason: string) => reason.includes(APP_ENDED) || reason.includes(ENDED_BY_ANDROID);
/** Ends the messages about actions that the app never received. */
export const NOT_SENT = 'so Probe did not touch it';
export const SIGN_IN_ENDED =
  'The saved sign-in no longer works, or the app shows another account. Sign in again from New session';
