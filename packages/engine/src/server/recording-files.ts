import { createReadStream, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Store } from '../storage/store.ts';

const RECORDING_PATH = /^\/artifacts\/([a-f0-9-]{36})\/([a-f0-9-]+\.(jpg|mjpeg))$/;

interface RecordingFile {
  sessionId: string;
  fileName: string;
}

/** Reads "/artifacts/<session>/<file>", or returns null for any other path. */
export function parseRecordingPath(path: string): RecordingFile | null {
  const [, sessionId, fileName] = path.match(RECORDING_PATH) ?? [];
  return sessionId && fileName ? { sessionId, fileName } : null;
}

/** Sends a screenshot or frame recording, or the byte range that was asked for. */
export function sendRecordingFile(
  store: Store,
  recording: RecordingFile,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const file = resolveContainedFile(store, recording);
  const { size } = statSync(file);
  const rangeHeader = request.headers.range;
  if (!rangeHeader && size === 0) {
    response.writeHead(200, { 'Accept-Ranges': 'bytes', 'Content-Length': 0, 'Content-Type': 'image/jpeg' }).end();
    return;
  }
  const range = rangeHeader ? parseRange(rangeHeader, size) : { start: 0, end: size - 1 };
  if (!range || range.start > range.end) {
    response.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
    return;
  }

  const { start, end } = range;
  if (rangeHeader) response.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  response.writeHead(rangeHeader ? 206 : 200, {
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Content-Type': 'image/jpeg',
  });
  createReadStream(file, { start, end })
    .on('error', () => response.destroy())
    .pipe(response);
}

/** Refuses links that lead out of the session's folder. */
function resolveContainedFile(store: Store, { sessionId, fileName }: RecordingFile) {
  const folder = realpathSync(store.sessionFolder(sessionId));
  if (folder !== join(realpathSync(store.recordingsRoot(sessionId)), sessionId)) throw Error('Invalid folder');
  const file = join(folder, fileName);
  if (realpathSync(file) !== file) throw Error('Invalid path');
  return file;
}

/** Supports "bytes=0-99", "bytes=100-" and "bytes=-100" (the last 100). */
function parseRange(header: string, size: number) {
  const match = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return null;
  const [, first, last] = match;
  const lastByte = size - 1;
  if (!first) return { start: Math.max(0, size - Number(last)), end: lastByte };
  return { start: Number(first), end: Math.min(Number(last || lastByte), lastByte) };
}
