import type { StartedAction } from '@probe/contract';
import { PICTURE_HOLD_MS } from './live-activity.ts';

/** Keeps the live picture back while the pointer travels: the effect of an action must not show before its cause. */
export class PictureHold {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onRelease: () => void;

  constructor(onRelease: () => void) {
    this.onRelease = onRelease;
  }

  get isHolding(): boolean {
    return this.timer !== undefined;
  }

  /** Without a pointer that travels there is nothing to wait for. A hold is never extended: quick steps would freeze the picture. */
  follow(action: StartedAction | undefined, isMotionReduced: boolean): void {
    if (!action?.box || isMotionReduced || this.isHolding) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.onRelease();
    }, PICTURE_HOLD_MS);
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
