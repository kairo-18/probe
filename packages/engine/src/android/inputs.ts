import { isAbsolute } from 'node:path';
import { z } from 'zod';
import type { AndroidLaunchInput } from '@probe/contract';
import { userNameSchema } from '../engine/input-schemas.ts';
import { maskUserText } from '../safety/user-text-secrets.ts';
import { HIDDEN_ACCOUNT } from './driver/account-text.ts';
import { cleanText as cleanScreenText } from './driver/visible-text.ts';
import { localPorts } from './local-ports.ts';
import { SecretMask } from '../safety/secret-mask.ts';

const mask = new SecretMask();
export function cleanText(text: string) {
  return mask.maskText(maskUserText(text));
}

const LABEL = /\[(?:private text|email|token|number|masked)\]/;
/** Names a control. `[account]` may be a part of it: every start is checked for the same one. */
const controlName = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (text) => text.trim() && !/[\p{Cc}]/u.test(text) && cleanText(text) === text && cleanScreenText(text) === text,
    'Use non-sensitive test values only.',
  )
  .refine(
    (text) => !LABEL.test(text),
    'Probe hides what is there, so use a control or text beside it, or a resource id.',
  );
/** On the screen the name of the account stands there, so nothing can be compared with its label. */
const plain = controlName.refine((text) => !text.includes(HIDDEN_ACCOUNT), 'Probe hides the name of the account.');
export const apkPath = z
  .string()
  .refine((file) => isAbsolute(file) && file.endsWith('.apk') && !file.includes('\0'), 'Choose a local .apk file.');
export const tap = z.strictObject({ target: controlName });
export const type = z.strictObject({
  target: controlName,
  text: plain.refine(
    (text) => /^[\x20-\x7e]+$/.test(text) && !text.includes('%s'),
    'Type letters without accents, digits and signs only.',
  ),
});
export const swipe = z.strictObject({
  direction: z.enum(['up', 'down', 'left', 'right']),
  target: controlName.optional(),
});
export const checkText = z.strictObject({ target: plain, expected: plain });
const title = plain.max(120).optional();
export const checkTextTool = checkText.extend({ title });
export const checkVisibleTool = z.strictObject({ text: plain, title });
export const MAX_ACTIONS = 50;
const action = z.discriminatedUnion('kind', [
  tap.extend({ kind: z.literal('tap') }),
  tap.extend({ kind: z.literal('hold') }),
  type.extend({ kind: z.literal('type') }),
  swipe.extend({ kind: z.literal('swipe') }),
  z.strictObject({ kind: z.literal('back') }),
]);
const journey = z.strictObject({ actions: z.array(action).min(1).max(MAX_ACTIONS), check: checkText });
/** Stored with the session, so that replays can run it. */
const resetCommand = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(
    (command) => cleanText(command) === command,
    'Keep passwords and tokens out of the reset command. Put them in a script.',
  );
export const androidInput = z
  .strictObject({
    apk: apkPath,
    localPorts: localPorts.optional(),
    hasInternet: z.boolean().optional(),
    resetCommand: resetCommand.optional(),
    signInId: z.uuid().optional(),
    instructions: z.string().max(8000),
    maxMinutes: z.int().min(5).max(60),
    modelRef: z.string().trim().min(1).optional(),
    journey: journey.optional(),
  })
  .refine(
    (input) => !input.resetCommand || input.localPorts?.length || input.hasInternet,
    'Name the port of the server that the command resets, or allow the internet.',
  )
  .refine(
    (input) => Boolean(input.modelRef) !== Boolean(input.journey),
    'Choose either a model or an Android journey.',
  ) satisfies z.ZodType<AndroidLaunchInput>;

export const androidSignInInput = z.strictObject({
  apk: apkPath,
  localPorts: localPorts.optional(),
  hasInternet: z.boolean().optional(),
  name: userNameSchema.optional(),
});
/** Private by nature, unlike every other text here. */
export const accountText = z
  .string()
  .trim()
  .min(3, 'Enter at least 3 characters that name the account.')
  .max(100, 'Enter up to 100 characters that name the account.');
