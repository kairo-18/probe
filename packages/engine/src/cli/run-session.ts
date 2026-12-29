import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type {
  LaunchInput,
  Project,
  SessionDetail,
  SessionTarget,
  Settings,
  Strategy,
  ViewportName,
} from '@probe/contract';
import { type CommandContext, printOutput, toColumns } from './commands.ts';

const POLL_INTERVAL_MS = 500;
const DEFAULT_MAX_TOKENS = 10_000_000;

/** Launches a session on a URL, waits for it and its verifications, and prints the result. */
export async function runSession(context: CommandContext, targetUrl: string) {
  const { rpc, options } = context;
  const { settings, projects } = await rpc('app.bootstrap', {});
  const target = chooseTarget(projects, targetUrl, options.project);
  const modelRef = options.model ?? (await chooseFreeModel(context, settings));
  if (!modelRef) throw Error('Select a model explicitly with --model. See probe models.');

  const { id } = await rpc('session.launch', buildLaunchInput(context, target, modelRef, settings));
  const session = await printSessionResult(context, id);
  if (hasFailed(session)) process.exitCode = 1;
}

export async function runAndroid(context: CommandContext, apk: string) {
  const { rpc, options } = context;
  const allowed = new Set(['journey', 'model', 'max-minutes', 'instructions', 'json', 'verify']);
  if (Object.keys(options).some((key) => !allowed.has(key))) throw Error('Unsupported option for Android.');
  let journey;
  if (options.journey !== undefined) {
    try {
      journey = JSON.parse(await readFile(options.journey, 'utf8'));
    } catch {
      throw Error('Choose a readable Android journey JSON file.');
    }
  }
  const { id } = await rpc('android.launch', {
    apk: resolve(apk),
    journey,
    modelRef: options.model,
    instructions: options.instructions ?? '',
    maxMinutes: Number(options['max-minutes'] ?? 15),
  });
  const session = await printSessionResult(context, id);
  if (session.endReason !== 'completed') process.exitCode = 2;
  else if (session.findings.length)
    process.exitCode = session.findings.some((finding) => finding.verification === 'Verified') ? 1 : 2;
  else process.exitCode = 0;
}

async function printSessionResult(context: CommandContext, id: string) {
  const { options } = context;
  if (!options.json) console.error('Session ' + id);
  const session = await waitForResult(context, id);
  printOutput(context, session, describeResult(session));
  return session;
}

function chooseTarget(projects: Project[], targetUrl: string, projectId?: string): SessionTarget {
  if (!projectId) return { mode: 'url', url: targetUrl };
  const project = projects.find((candidate) => candidate.id === projectId);
  if (!project) throw Error('There is no project with this ID.');
  if (URL.parse(targetUrl)?.href !== new URL(project.url).href)
    throw Error(`The address of this project is ${project.url}.`);
  return { mode: 'project', projectId };
}

/** Never picks a model that may cost extra: that needs --model. */
async function chooseFreeModel({ rpc }: CommandContext, settings: Settings) {
  const { harnesses } = await rpc('harness.list', {});
  const freeModels = harnesses
    .flatMap((harness) => harness.models)
    .filter((model) => model.policy !== 'blocked' && ['subscription', 'free', 'local'].includes(model.billing));
  const preferred =
    freeModels.find((model) => model.ref === settings.modelRef) ??
    freeModels.find((model) => model.harness === settings.harness) ??
    freeModels[0];
  return preferred?.ref;
}

function buildLaunchInput(
  { options }: CommandContext,
  target: SessionTarget,
  modelRef: string,
  settings: Settings,
): LaunchInput {
  const maxTokens = options['max-tokens'];
  return {
    modelRef,
    target,
    instructions: options.instructions ?? '',
    signInAs: options.as?.split(','),
    testers: Number(options.testers ?? settings.testers),
    strategies: (options.strategy || 'exploratory,functional,responsive').split(',') as Strategy[],
    viewports: (options.viewport || 'desktop,phone').split(',') as ViewportName[],
    maxMinutes: Number(options['max-minutes'] ?? 15),
    budgetUsd: Number(options.budget ?? settings.budgetUsd),
    maxTokens: maxTokens === 'none' ? null : Number(maxTokens ?? DEFAULT_MAX_TOKENS),
  };
}

async function waitForResult({ rpc }: CommandContext, id: string) {
  for (;;) {
    await sleep(POLL_INTERVAL_MS);
    const session = await rpc('session.get', { id });
    const isVerifying = session.findings.some((finding) => finding.verification === 'Verifying');
    if (session.endedAt && !isVerifying) return session;
  }
}

function describeResult({ id, endReason, events, testers, findings, review }: SessionDetail) {
  return [
    `${id} ${endReason} ${events.length} steps`,
    ...testers.map(
      (tester) =>
        `${tester.name}${tester.signInAs ? ' as ' + tester.signInAs : ''} ${tester.status} ${tester.statusReason || ''}`,
    ),
    ...findings.map((finding) => toColumns(finding.label, finding.verification, finding.title)),
    ...(review?.length ? ['What limited this run:', ...review.map((note) => '- ' + note.text)] : []),
  ];
}

function hasFailed({ endReason, testers }: SessionDetail) {
  return endReason === 'error' || endReason === 'usage-limit' || testers.some((tester) => tester.status === 'failed');
}
