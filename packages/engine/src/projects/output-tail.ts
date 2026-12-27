import type { Readable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { SecretMask } from '../safety/secret-mask.ts';

const MAX_KEPT_CHARACTERS = 8000;
const MAX_LINES_SHOWN = 12;
const MAX_LINE_LENGTH = 300;

/** The last output of a command, to explain why it failed. Reading also keeps the command from blocking. */
export class OutputTail {
  private text = '';

  constructor(...streams: Readable[]) {
    for (const stream of streams)
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        this.text = (this.text + chunk).slice(-MAX_KEPT_CHARACTERS);
      });
  }

  /** Starts with a new line, or is empty when there was no output. */
  describe() {
    const lines = stripVTControlCharacters(this.text)
      .split(/\r?\n/)
      .map((line) => line.trimEnd().slice(0, MAX_LINE_LENGTH))
      .filter(Boolean)
      .slice(-MAX_LINES_SHOWN);
    return lines.length ? '\nLast output:\n' + new SecretMask().maskText(lines.join('\n')) : '';
  }
}
