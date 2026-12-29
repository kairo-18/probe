import type { AndroidNode } from '../device.ts';
import { controlsNamed } from '../journey/find-control.ts';
import { DeviceError } from './device-error.ts';

export function findTarget(nodes: AndroidNode[], target: string): AndroidNode {
  if (!target.trim()) throw new DeviceError('Name a control');
  const [match, ...others] = controlsNamed({ nodes }, target);
  if (others.length) throw new DeviceError('Several controls on the screen match that name');
  if (!match) throw new DeviceError('No control on the screen matches that name');
  return match;
}
