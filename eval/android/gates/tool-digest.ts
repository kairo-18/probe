import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { digestFiles } from '../ownership/identity.ts';

/** Over all code of this folder: rules that change after a run must not judge it as if they had been there. */
export async function digestTools() {
  const entries = await readdir(import.meta.dirname, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.ts'));
  return digestFiles(files.map((entry) => path.join(entry.parentPath, entry.name)).sort());
}
