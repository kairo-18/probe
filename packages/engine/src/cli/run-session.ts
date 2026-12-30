import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type {
  AndroidSite,
  CustomTesterInput,
  LaunchInput,
  Project,
  SessionDetail,
  SessionTarget,
  Settings,
  Strategy,
  ViewportName,
} from '@probe/contract';
import { msToFirstVerifiedBug } from '../findings/first-verified-bug.ts';
import { shellQuote } from '../shared/shell-quote.ts';
import type { CliOptions } from './command-line.ts';
import { type CommandContext, printOutput, toColumns } from './commands.ts';

const POLL_INTERVAL_MS = 500;
const DEFAULT_MAX_TOKENS = 10_000_000;

/** Launches a session on a URL or, with --electron, on a desktop app, waits for it and its verifications, and prints the result. */
export async function runSession(context: CommandContext, targetUrl?: string) {
  const { rpc, options } = context;
  const { settings, projects } = await rpc('app.bootstrap', {});
  const target = chooseTarget(projects, targetUrl, options);
  const modelRef = options.model ?? (await chooseFreeModel(context, settings));
  if (!modelRef) throw Error('Select a model explicitly with --model. See probe models.');

  const { id } = await rpc('session.launch', buildLaunchInput(context, target, modelRef, settings));
  const session = await printSessionResult(context, id);
  if (hasFailed(session)) process.exitCode = 1;
}

export async function runAndroid(context: CommandContext, apk: string) {
  const { rpc, options } = context;
  const allowed = new Set([
    'journey',
    'local-port',
    'model',
    'max-minutes',
    'instructions',
    'json',
    'verify',
    'as',
    'reset-command',
    'internet',
  ]);
  if (Object.keys(options).some((key) => !allowed.has(key))) throw Error('Unsupported option for Android.');
  let journey;
  if (options.journey !== undefined) {
    try {
      journey = JSON.parse(await readFile(options.journey, 'utf8'));
    } catch {
      throw Error('Choose a readable Android journey JSON file.');
    }
  }
  const { signInId, localPorts, hasInternet } = await chooseAndroidUser(context);
  const { id } = await rpc('android.launch', {
    apk: resolve(apk),
    localPorts,
    hasInternet,
    resetCommand: options['reset-command'] && startHere(options['reset-command']),
    signInId,
    journey,
    modelRef: options.model,
    instructions: options.instructions ?? '',
    maxMinutes: Number(options['max-minutes'] ?? 15),
  });
  const session = await printSessionResult(context, id);
  if (session.endReason !== 'completed') process.exitCode = 2;
  else if (session.findings.length)
    process.exitCode = session.findings.some((finding) => finding.verification === 'Verified') ? 1 : 2;
  else process.exitCode = session.review?.length ? 2 : 0;
}

/** What the app of a saved user may reach is known, so it can be left out. */
async function chooseAndroidUser({ rpc, options }: CommandContext) {
  const localPorts = parsePorts(options['local-port']);
  if (options.as === undefined) return { localPorts, hasInternet: options.internet };
  const { projects } = await rpc('app.bootstrap', {});
  const saved = projects.flatMap(({ name: app, signIns }) =>
    signIns.filter(({ android }) => android).map((user) => ({ app, user })),
  );
  // The ID tells users of the same name apart, one for each app.
  const matches = saved.filter(({ user }) => [user.id, user.name.toLowerCase()].includes(options.as!.toLowerCase()));
  const [match] = matches;
  if (!match) throw Error(`There is no saved Android user ${options.as}. Use probe sign-in <app.apk> first.`);
  if (matches.length > 1) {
    const choices = matches.map(({ app, user }) => `${user.id} (${app})`).join(', ');
    throw Error(`Several apps have a user ${options.as}. Use --as with one of these: ${choices}`);
  }
  const { android } = match.user;
  return {
    signInId: match.user.id,
    localPorts: localPorts ?? android?.localPorts,
    hasInternet: options.internet ?? android?.hasInternet,
  };
}

/** The engine runs it elsewhere, but `./reset.sh` means this folder. */
const startHere = (command: string) => `cd ${shellQuote(process.cwd())} || exit\n${command}`;

/** `--local-port 3000,8081`, or the option twice. */
export function parsePorts(values?: string[]) {
  const ports = values?.flatMap((value) => value.split(','));
  if (ports?.some((port) => !/^\d{4,5}$/.test(port))) throw Error('Write local ports as --local-port 3000,8081.');
  return ports?.map(Number);
}

async function printSessionResult(context: CommandContext, id: string) {
  const { options } = context;
  if (!options.json) console.error('Session ' + id);
  const session = await waitForResult(context, id);
  printOutput(context, session, describeResult(session));
  return session;
}

function chooseTarget(
  projects: Project[],
  targetUrl: string | undefined,
  { electron, project: projectId }: CliOptions,
): SessionTarget {
  if (electron && targetUrl) throw Error('Pass a URL or --electron, not both.');
  if (electron) return { mode: 'electron', path: electron.startsWith('~/') ? electron : resolve(electron) };
  if (!targetUrl) throw Error('Pass the URL to test, or --electron and the path of a desktop app.');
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
  const customTesters = options.tester?.length ? options.tester.map(parseTesterSpec) : undefined;
  const testers = options.testers ? Number(options.testers) : (customTesters?.length ?? settings.testers);
  return {
    modelRef,
    target,
    instructions: options.instructions ?? '',
    signInAs: options.as?.split(','),
    blockedPaths: options['block-path'],
    testers,
    customTesters,
    strategies: (options.strategy || 'exploratory,functional,responsive').split(',') as Strategy[],
    viewports: (options.viewport || 'desktop,phone').split(',') as ViewportName[],
    maxMinutes: Number(options['max-minutes'] ?? 15),
    budgetUsd: Number(options.budget ?? settings.budgetUsd),
    maxTokens: maxTokens === 'none' ? null : Number(maxTokens ?? DEFAULT_MAX_TOKENS),
  };
}

/** Accepts either JSON ({"name":"Aria","role":"Auditor","task":"..."}) or Name[:Role]. */
export function parseTesterSpec(spec: string): CustomTesterInput {
  const trimmed = spec.trim();
  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('Invalid --tester JSON object');
    return parsed as CustomTesterInput;
  }
  const [name, role] = trimmed.split(':');
  return {
    ...(name?.trim() ? { name: name.trim() } : {}),
    ...(role?.trim() ? { role: role.trim() } : {}),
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

function describeResult(session: SessionDetail) {
  const { id, endReason, events, testers, findings, review, androidSites } = session;
  return [
    `${id} ${endReason} ${events.length} steps`,
    describeFirstVerifiedBug(session),
    ...testers.map(
      (tester) =>
        `${tester.name}${tester.signInAs ? ' as ' + tester.signInAs : ''} ${tester.status} ${tester.statusReason || ''}`,
    ),
    ...findings.map((finding) => toColumns(finding.label, finding.verification, finding.title)),
    ...(androidSites?.length
      ? ['Sites, those of Google services on the emulator too:', ...androidSites.map(describeSite)]
      : []),
    ...(review?.length ? ['What limited this run:', ...review.map((note) => '- ' + note.text)] : []),
  ];
}

const describeSite = ({ host, port, outcome }: AndroidSite) =>
  `- ${host.includes(':') ? `[${host}]` : host}:${port}${outcome === 'reached' ? '' : ` ${outcome}`}`;

function describeFirstVerifiedBug(session: SessionDetail) {
  const milliseconds = msToFirstVerifiedBug(session);
  if (milliseconds === null) return 'First verified bug: none';
  return `First verified bug: ${(milliseconds / 1000).toFixed(1)} s after launch, start and replays included`;
}

function hasFailed({ endReason, testers }: SessionDetail) {
  return endReason === 'error' || endReason === 'usage-limit' || testers.some((tester) => tester.status === 'failed');
}
