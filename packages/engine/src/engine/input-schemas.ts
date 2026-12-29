import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { MAX_TESTERS, type CustomTesterInput, type LaunchInput } from '@probe/contract';
import { isElectronAddress } from '../electron/electron-address.ts';
import { SecretMask } from '../safety/secret-mask.ts';

export const requiredText = z.string().trim().min(1);

export const targetUrlSchema = requiredText
  .url({ protocol: /^https?$/ })
  .refine((url) => !containsCredentials(url), 'Remove credentials from the URL');

/** Where to replay a finding: a web address, or another build of a desktop app. */
export const replayUrlSchema = z.union([requiredText.refine(isElectronAddress), targetUrlSchema]);

function containsCredentials(rawUrl: string) {
  const { username, password } = new URL(rawUrl);
  return !!username || !!password || new SecretMask().maskText(rawUrl) !== rawUrl;
}

export const projectSchema = z.object({
  name: requiredText,
  path: requiredText.nullable(),
  startCommand: z.string().nullable(),
  url: targetUrlSchema,
});

export const sessionTargetSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('url'), url: targetUrlSchema }),
  z.object({ mode: z.literal('project'), projectId: requiredText }),
  z.object({ mode: z.literal('electron'), path: requiredText }),
  projectSchema.extend({ mode: z.literal('create'), path: z.string(), startCommand: z.string() }),
]);

/** Names are listed with commas on the command line, and reach the testers. */
export const userNameSchema = requiredText.max(40).regex(/^[^,"\p{Cc}]+$/u, 'Use a name without commas or quotes');

const strategySchema = z.enum(['exploratory', 'functional', 'edge-cases', 'responsive']);
const viewportSchema = z.enum(['desktop', 'tablet', 'phone']);
const testerLabelSchema = z.string().trim().max(60);

export const customTesterSchema = z.object({
  name: testerLabelSchema.optional(),
  role: testerLabelSchema.optional(),
  strategy: strategySchema.optional(),
  viewport: viewportSchema.optional(),
  signInAs: z.union([z.literal(''), userNameSchema]).optional(),
  task: z.string().max(4000).optional(),
}) satisfies z.ZodType<CustomTesterInput>;

export const launchInputSchema = z
  .object({
    target: sessionTargetSchema,
    instructions: z.string(),
    strategies: z.array(strategySchema).min(1),
    viewports: z.array(viewportSchema).min(1),
    modelRef: requiredText,
    testers: z.int().min(1).max(MAX_TESTERS),
    budgetUsd: z.number().min(1).max(25),
    maxTokens: z.int().min(100_000).max(100_000_000).nullable(),
    maxMinutes: z.number().min(5).max(60),
    blockedPaths: z.array(requiredText.startsWith('/')).max(20).optional(),
    signInAs: z
      .array(userNameSchema)
      .refine((names) => new Set(names.map((name) => name.toLowerCase())).size === names.length, 'Name each user once')
      .optional(),
    customTesters: z.array(customTesterSchema).min(1).max(MAX_TESTERS).optional(),
  })
  .refine(
    (input) => !input.customTesters || input.customTesters.length === input.testers,
    'Custom testers list must match the number of testers',
  ) satisfies z.ZodType<LaunchInput>;

const harnessId = z.enum(['opencode', 'pi', 'claude-code', 'codex']);

export const settingsPatchSchema = z
  .strictObject({
    harness: harnessId.nullable(),
    modelRef: requiredText.nullable(),
    fixAgent: z.enum(['claude-code', 'codex', 'opencode', 'pi']),
    testers: z.literal([1, 3, 5]),
    budgetUsd: z.literal([2, 5, 10]),
    verifyReplays: z.literal([1, 3, 5]),
    localOnly: z.boolean(),
    notifyCritical: z.boolean(),
    recordingsDir: requiredText.refine(isAbsolute),
    keepRecordings: z.enum(['7 days', '30 days', 'Forever']),
    recordVideo: z.boolean(),
    saveBodies: z.boolean(),
    maskSecrets: z.boolean(),
    theme: z.enum(['light', 'dark']),
    editor: z.enum(['vscode', 'cursor', 'zed']),
    harnessPaths: z.partialRecord(harnessId, z.string()),
  })
  .partial();

export const triageSchema = z.enum(['accepted', 'open', 'dismissed']);
export const sessionNameSchema = requiredText.max(80);
export const maskedValuesSchema = z.array(z.string());
