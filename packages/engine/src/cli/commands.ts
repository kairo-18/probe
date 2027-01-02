import { resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { Finding } from '@probe/contract';
import { toElectronAddress } from '../electron/electron-address.ts';
import type { CallRpc } from '../server/http-server.ts';
import type { CliOptions } from './command-line.ts';

export interface CommandContext {
  rpc: CallRpc;
  options: CliOptions;
}

/** Prints the data as JSON with --json, otherwise the lines. Lines may quote web pages, so terminal codes are removed. */
export function printOutput({ options }: CommandContext, data: unknown, lines: string[]) {
  console.log(options.json ? JSON.stringify(data) : stripVTControlCharacters(lines.join('\n')));
}

export async function printModels(context: CommandContext) {
  const { harnesses } = await context.rpc('harness.list', {});
  const lines = harnesses.flatMap((harness) => [
    harness.label + ' ' + harness.detail,
    ...harness.models.map((model) => toColumns(model.ref, model.billingLabel, model.policyNote)),
  ]);
  printOutput(context, harnesses, lines);
}

export async function printSessions(context: CommandContext) {
  const { sessions } = await context.rpc('app.bootstrap', {});
  const lines = sessions.map((session) =>
    toColumns(session.id, session.name, session.endReason || 'active', session.bugCount),
  );
  printOutput(context, sessions, lines);
}

export async function printFindings(context: CommandContext) {
  const findings = await loadFindings(context);
  const lines = findings.map((finding) =>
    toColumns(finding.sessionId, finding.label, finding.id, finding.verification, finding.title),
  );
  printOutput(context, findings, lines);
}

/** Exits with 1 when the bug still reproduces, so that scripts can tell. */
export async function verifyFinding(context: CommandContext, idOrLabel: string) {
  const findings = await loadFindings(context);
  const matches = findings.filter(({ id, label }) => id === idOrLabel || label === idOrLabel);
  const [finding] = matches;
  if (!finding) throw Error('Finding not found');
  if (matches.length > 1) throw Error('Use the finding ID or specify --session for this label.');

  const { apk, electron, value: values } = context.options;
  if (apk !== undefined && (!apk || electron || context.options.url !== undefined || values !== undefined))
    throw Error('Choose one APK, without --url, --electron or --value.');
  if (electron && context.options.url !== undefined) throw Error('Pass --url or --electron, not both.');
  const url = electron ? toElectronAddress(electron) : context.options.url;
  const result = apk
    ? await context.rpc('android.verify', { id: finding.id, apk: resolve(apk) })
    : await context.rpc('finding.verify', { id: finding.id, url, values });
  printOutput(context, result, [
    result.label + ' ' + result.title,
    result.verification + ' ' + result.runsText,
    result.verificationNote || '',
    ...(result.shorterSteps?.map((step, index) => `Shorter replay ${index + 1}. ${step}`) ?? []),
  ]);
  if (result.verification === 'Interrupted' || result.verification === 'Verification error') process.exitCode = 2;
  else if (result.replays.reproduced) process.exitCode = 1;
  else if (result.verification === 'No longer reproduces' || (!apk && result.verification === 'Not reproduced'))
    process.exitCode = 0;
  else process.exitCode = 2;
}

/** The findings of the session given with --session, or of all sessions. */
async function loadFindings({ rpc, options }: CommandContext): Promise<Finding[]> {
  const { sessions } = await rpc('app.bootstrap', {});
  const selected = sessions.filter((session) => !options.session || session.id === options.session);
  if (options.session && !selected.length) throw Error('Unknown session');
  const details = await Promise.all(selected.map((session) => rpc('session.get', { id: session.id })));
  return details.flatMap((detail) => detail.findings);
}

export function toColumns(...values: (string | number | null)[]) {
  return values.join('\t');
}

export async function androidRegression(context: CommandContext, id: string) {
  const { rpc, options } = context;
  const { save, remove, apk } = options;
  if (
    [save, remove, apk].filter(Boolean).length !== 1 ||
    Object.keys(options).some((key) => !['save', 'remove', 'apk', 'verify', 'json'].includes(key))
  )
    throw Error('Choose one of --save, --remove or --apk <file>.');
  const finding = (await loadFindings(context)).find((item) => item.id === id);
  if (!finding?.android) throw Error('Use the full ID of an Android finding.');
  if (apk) {
    const result = await rpc('android.regression', { id, apk: resolve(apk) });
    const last = result.regression?.lastRun;
    if (!last) throw Error('No regression verdict recorded.');
    printOutput(context, result, [last.status, last.note]);
    process.exitCode = last.status === 'Passed' ? 0 : last.status === 'Needs review' ? 2 : 1;
    return;
  }
  const result = await rpc('regression.save', { id, expectedText: save ? finding.android.check.expected : null });
  printOutput(context, result, [save ? 'Regression check saved.' : 'Regression check removed.']);
  process.exitCode = 0;
}
