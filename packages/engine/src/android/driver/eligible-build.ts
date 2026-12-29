// Which builds the preview may run, judged by the final merged manifest. Unknown counts as no.
import type { AndroidBuild } from '@probe/contract';
import type { Inspection } from '../../../../../eval/android/inspect-apk.ts';
import type { Launcher } from '../../../../../eval/android/manifest.ts';
import { DeviceError } from './device-error.ts';

const DEVICE_SDK = 34;
const DEVICE_ABI = 'arm64-v8a';

export interface EligibleBuild extends AndroidBuild {
  /** Component to start, for example `dev.example/dev.example.MainActivity`. */
  launcher: string;
  isTestOnly: boolean;
}

/** `hasServer`: the app may use a server on this Mac, such as the one that serves the code of a React Native app. */
export function requireEligibleBuild({ digest, facts, failure }: Inspection, hasServer = false): EligibleBuild {
  if (!digest || !facts) throw new DeviceError(`The APK could not be inspected (${failure ?? 'unknown'})`);
  refuseWhen(facts.isDebuggable !== true, 'is not debuggable. Use a development build');
  refuseWhen(facts.isSplit !== false, 'is one part of a split app. Build a single APK');
  refuseWhen(facts.isTestOnly === 'unknown', 'does not say clearly whether it is for tests only');
  refuseWhen(facts.minSdk > DEVICE_SDK, `needs Android SDK ${facts.minSdk}, and the emulator has ${DEVICE_SDK}`);
  refuseWhen(facts.abis.length > 0 && !facts.abis.includes(DEVICE_ABI), `has no native code for ${DEVICE_ABI}`);
  refuseWhen(
    facts.bundledCode === 'not-found' && !hasServer,
    'does not contain its own code. Name the port of its development server, or bundle the code into the APK',
  );
  const [signer, ...otherSigners] = facts.signers;
  if (!signer || otherSigners.length > 0) throw refusal('needs exactly one signer');
  const launcher = requireLauncher(facts.launchers);
  const packageName = facts.applicationId;
  return {
    packageName,
    digest,
    signer,
    ...(facts.bundledCode === 'not-found' ? { isCodeServed: true } : {}),
    launcher: `${packageName}/${launcher.component}`,
    isTestOnly: facts.isTestOnly === true,
  };
}

function requireLauncher([launcher, ...others]: Launcher[]) {
  if (!launcher || others.length > 0) throw refusal('needs exactly one launcher activity');
  refuseWhen(launcher.isEnabled !== true || launcher.isExported !== true, 'has a launcher that cannot be started');
  return launcher;
}

function refuseWhen(isRefused: boolean, reason: string) {
  if (isRefused) throw refusal(reason);
}

function refusal(reason: string) {
  return new DeviceError(`This build ${reason}`);
}
