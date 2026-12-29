/** The message is shown as it is, so it never holds a path, app text or a tool's own words. */
export class DeviceError extends Error {}

/** The screen may only be changing. Reading again can help. */
export class ScreenNotReady extends DeviceError {}
