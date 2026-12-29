import { parseArgs } from 'node:util';

export const USAGE = `probe run <url> [--instructions text] [--model harness:provider/model] [--testers n] [--strategy a,b] [--viewport a,b] [--max-minutes n] [--budget n] [--max-tokens n|none] [--as user,user] [--project id] [--verify 1|3|5] [--json]
probe android <app.apk> (--journey <file.json> | --model harness:provider/model) [--instructions text] [--verify 1|3|5] [--max-minutes n] [--json]
probe regression <finding id> (--save | --remove | --apk <app.apk>) [--json]
probe verify <id or label> --apk <app.apk> [--session id] [--json]
probe sign-in <url> [--as user]
probe verify <id or label> [--session id] [--url url] [--value text]
probe models | sessions | findings [--session id] [--json]`;

const text = { type: 'string' } as const;
const OPTIONS = {
  apk: text,
  save: { type: 'boolean' },
  remove: { type: 'boolean' },
  journey: text,
  instructions: text,
  model: text,
  testers: text,
  strategy: text,
  viewport: text,
  'max-minutes': text,
  budget: text,
  'max-tokens': text,
  verify: text,
  as: text,
  project: text,
  json: { type: 'boolean' },
  url: text,
  session: text,
  value: { type: 'string', multiple: true },
  help: { type: 'boolean', short: 'h' },
} as const;

export function parseCommandLine() {
  const { values: options, positionals } = parseArgs({ allowPositionals: true, options: OPTIONS });
  const [command, argument] = positionals;
  return { command, argument, options };
}

export type CliOptions = ReturnType<typeof parseCommandLine>['options'];
