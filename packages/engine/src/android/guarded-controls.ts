// Controls that a tester may not use by itself, and that no replay of its steps may use either. Written steps may.
import type { AndroidAction, SessionSummary } from '@probe/contract';
import { isForbiddenDestructiveControl } from '../safety/destructive-controls.ts';
import { isSignOut } from '../safety/sign-out-controls.ts';
import type { AndroidNode, AndroidScreen } from './device.ts';
import { controlsNamed } from './journey/find-control.ts';
import { isAround } from './journey/names-beside.ts';

export class ControlRefused extends Error {}

/** Throws ControlRefused by the names that the control has at that moment. */
export type ControlGuard = (action: AndroidAction, screen: AndroidScreen) => void;

export function guardFor(session: SessionSummary): ControlGuard | undefined {
  const { androidUser, androidHasInternet, androidJourney, instructions } = session;
  if (androidJourney) return undefined;
  return (action, screen) => {
    // Typing taps its target first, whatever that is.
    if (action.kind !== 'tap' && action.kind !== 'hold' && action.kind !== 'type') return;
    const controls = controlsNamed(screen, action.target);
    const isField = action.kind === 'type' && controls.some((control) => control.isField);
    // A field may ask why something is deleted. Only what else lies in the middle of it counts.
    const names = isField
      ? controls
          .flatMap((control) => listTouched(control, screen).filter((node) => node.clickable && !node.isField))
          .flatMap(namesOf)
      : [action.target, ...controls.flatMap((control) => namesAround(control, screen))];
    if (androidUser && names.some((name) => isSignOut(name)))
      throw new ControlRefused('Probe does not sign out, because the saved sign-in is used again.');
    if (androidHasInternet && names.some((name) => isForbiddenDestructiveControl(name, instructions)))
      throw new ControlRefused(
        'Probe does not use controls that delete something online unless the instructions ask for it.',
      );
  };
}

/**
 * A label belongs to the button around it, and the button goes by all the labels in it, also the hidden ones. So does
 * whatever lies under the finger, which is in the middle.
 */
function namesAround(control: AndroidNode, screen: AndroidScreen) {
  const frames = screen.nodes.filter(
    (node) => node.clickable && isAround(node, control) && sizeOf(node) >= sizeOf(control),
  );
  const button = control.clickable ? control : (frames.toSorted((one, two) => sizeOf(one) - sizeOf(two))[0] ?? control);
  return [control, button, ...listTouched(button, screen)].flatMap(namesOf);
}

function listTouched(button: AndroidNode, { nodes }: AndroidScreen) {
  const inside = nodes.filter((node) => node !== button && isAround(button, node) && sizeOf(node) <= sizeOf(button));
  return inside.filter((node) => !node.clickable || isAround(node, button));
}

const namesOf = ({ id, text, description, hiddenText = '' }: AndroidNode) => [
  toWords(id),
  text,
  description,
  hiddenText,
];

const sizeOf = ({ box }: AndroidNode) => box.w * box.h;

/** `id/btnLogOut` and `id/log_out` say it too. */
const toWords = (id: string) =>
  id
    .replace(/^.*\bid\//, '')
    .replaceAll(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ');
