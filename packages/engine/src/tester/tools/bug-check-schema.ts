import { z } from 'zod';
import type { BugCheck } from '@probe/contract';

export const shortText = z.string().trim().min(1).max(1000);
export const stepNumber = z.number().int().nonnegative();

const target = z
  .object({
    role: shortText.optional(),
    name: shortText.optional(),
    css: shortText.optional(),
    nth: stepNumber.optional(),
    exact: z.boolean().optional(),
  })
  .refine((locator) => locator.role || locator.css, 'Specify role and name, or css');

const elementText = z
  .object({
    type: z.literal('elementText'),
    target,
    equals: z.string().max(1000).optional(),
    includes: shortText.optional(),
  })
  .refine((check) => check.includes || check.equals !== undefined);

const elementCount = z
  .object({ type: z.literal('elementCount'), target, min: stepNumber.optional(), max: stepNumber.optional() })
  .refine((check) => check.min !== undefined || check.max !== undefined);

const elementState = z.object({
  type: z.literal('elementState'),
  target,
  state: z.enum(['visible', 'hidden', 'enabled', 'disabled']),
});

const requestCount = z.object({
  type: z.literal('requestCount'),
  method: shortText,
  path: shortText,
  min: stepNumber.min(1),
});

const requestStatus = z.object({
  type: z.literal('requestStatus'),
  method: shortText,
  path: shortText,
  status: z.number().int().min(100).max(599),
});

const bugCheck = z.discriminatedUnion('type', [
  z.object({ type: z.literal('textVisible'), text: shortText }),
  z.object({ type: z.literal('textAbsent'), text: shortText }),
  z.object({ type: z.literal('urlMatches'), pattern: shortText }),
  z.object({ type: z.literal('elementCovered'), target }),
  elementState,
  elementText,
  elementCount,
  requestCount,
  requestStatus,
  z.object({ type: z.literal('consoleError'), includes: shortText }),
  z.object({ type: z.literal('blankPage') }),
  z.object({ type: z.literal('horizontalOverflow') }),
  z.object({ type: z.literal('brokenImage'), target: target.optional(), srcIncludes: shortText.optional() }),
]);

export const bugChecksSchema = z.array(bugCheck).min(1).max(8) satisfies z.ZodType<BugCheck[]>;

/**
 * What a tester is shown: one flat object, a sixth of the size, which counts because the model reads it again at every
 * turn. The strict schema above still decides what is accepted.
 */
const shownCheck = z.object({
  type: z
    .enum(bugCheck.options.map((option) => option.shape.type.value) as [BugCheck['type'], ...BugCheck['type'][]])
    .describe(
      'textVisible and textAbsent take text. urlMatches: pattern. elementCovered: target. elementState: target, state. elementText: target, equals or includes. elementCount: target, min or max. requestCount: method, path, min. requestStatus: method, path, status. consoleError: includes. brokenImage: optional target or srcIncludes.',
    ),
  target: z
    .object({
      role: z.string().optional(),
      name: z.string().optional(),
      css: z.string().optional(),
      nth: z.number().optional(),
      exact: z.boolean().optional(),
    })
    .optional()
    .describe('role and name, or css'),
  state: z.enum(['visible', 'hidden', 'enabled', 'disabled']).optional(),
  ...Object.fromEntries(
    ['text', 'pattern', 'equals', 'includes', 'method', 'path', 'srcIncludes'].map((field) => [
      field,
      z.string().optional(),
    ]),
  ),
  ...Object.fromEntries(['min', 'max', 'status'].map((field) => [field, z.number().optional()])),
});

export const shownBugChecksSchema = z.array(shownCheck).min(1).max(8).pipe(bugChecksSchema);
