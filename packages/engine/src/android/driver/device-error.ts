/** The message is shown as it is, so it never holds a path, app text or a tool's own words. */
export class DeviceError extends Error {}

/** The screen may only be changing. Reading again can help. */
export class ScreenNotReady extends DeviceError {}

/** Only the text of an error leaves the worker, so the engine knows these two by it. */
export const APP_ENDED = 'The app closed or crashed';
/** Ends the messages about actions that the app never received. */
export const NOT_SENT = 'so Probe did not touch it';
