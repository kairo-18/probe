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
  const finding = findings.find(({ id, label }) => id === idOrLabel || label === idOrLabel);
  if (!finding) throw Error('Finding not found');

  const { electron, value: values } = context.options;
  const url = electron ? toElectronAddress(electron) : context.options.url;
  const result = await context.rpc('finding.verify', { id: finding.id, url, values });
  printOutput(context, result, [
    result.label + ' ' + result.title,
    result.verification + ' ' + result.runsText,
    result.verificationNote || '',
  ]);
  if (result.verification === 'Interrupted' || result.verification === 'Verification error') process.exitCode = 2;
  else process.exitCode = result.replays.reproduced ? 1 : 0;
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
