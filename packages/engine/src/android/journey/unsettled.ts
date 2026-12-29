/** Nothing on the screen followed the action. The app may have ignored it, which can be a bug. */
export class NoVisibleEffect extends Error {
  /** Texts of the app that showed for a moment. Untrusted. */
  readonly passing: string[];

  constructor(message: string, passing: string[] = []) {
    super(message);
    this.passing = passing;
  }
}

/** The screen is not the one the last action left. Nothing was sent to the app. */
export class ChangedByItself extends Error {}

/** The app received the action, but its effect did not come to an end in time. */
export class StillChanging extends Error {}
