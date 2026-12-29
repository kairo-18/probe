import type { ConsoleMessage, Page, Request, Response } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ConsoleEntry, NetworkEntry } from '@probe/contract';
import type { SecretMask } from '../safety/secret-mask.ts';

const MAX_BODY_LENGTH = 4000;
const MAX_MESSAGE_LENGTH = 2000;

type RecordingFields = 'id' | 'testerId' | 'k' | 't';
export type ObservedRequest = Omit<NetworkEntry, RecordingFields>;
export type ObservedMessage = Omit<ConsoleEntry, RecordingFields>;

/** What bug checks need to know about past requests and console messages. */
export interface ActivityLogs {
  network: Pick<NetworkEntry, 'path' | 'method' | 'status'>[];
  console: Pick<ConsoleEntry, 'level' | 'message'>[];
}

export interface ActivityListeners {
  onRequest?: (request: ObservedRequest) => void;
  onConsoleMessage?: (message: ObservedMessage) => void;
}

/** Watches a page's console and network, and keeps a masked log of both. */
export class PageActivity {
  readonly logs: ActivityLogs;
  private readonly startTimes = new Map<Request, number>();
  private readonly mask: SecretMask;
  private readonly listeners: ActivityListeners;
  private readonly saveBodies: boolean;

  /** `logs` continues those of an earlier page. */
  constructor(
    mask: SecretMask,
    listeners: ActivityListeners,
    saveBodies: boolean,
    logs: ActivityLogs = { network: [], console: [] },
  ) {
    this.logs = logs;
    this.mask = mask;
    this.listeners = listeners;
    this.saveBodies = saveBodies;
  }

  watch(page: Page) {
    page.on('console', (message) => this.recordConsoleMessage(message));
    page.on('pageerror', (error) => this.recordUncaughtError(error));
    page.on('request', (request) => this.startTimes.set(request, Date.now()));
    page.on('requestfinished', (request) => this.recordFinishedRequest(request));
    page.on('requestfailed', (request) => this.recordFinishedRequest(request));
  }

  /** Waits until no request is in flight, or until the page has had long enough. */
  async waitUntilSettled(longestMs = 1800) {
    const deadline = Date.now() + longestMs;
    do {
      await sleep(70);
    } while (this.startTimes.size && Date.now() < deadline);
  }

  private recordConsoleMessage(message: ConsoleMessage) {
    const { url, lineNumber } = message.location();
    const source = url ? shortenSourcePosition(`${url}:${lineNumber + 1}`) : '';
    this.addConsoleEntry(consoleLevel(message.type()), message.text(), source);
  }

  private recordUncaughtError(error: Error) {
    const firstPosition = error.stack?.split('\n').find((line) => /:\d+:\d+/.test(line)) ?? '';
    this.addConsoleEntry('error', `Uncaught ${error.name}: ${error.message}`, shortenSourcePosition(firstPosition));
  }

  addConsoleEntry(level: ConsoleEntry['level'], message: string, source: string) {
    const entry = {
      level,
      message: this.mask.maskText(message).slice(0, MAX_MESSAGE_LENGTH),
      source: this.mask.maskText(source),
    };
    this.logs.console.push(entry);
    this.listeners.onConsoleMessage?.(entry);
  }

  private recordFinishedRequest(request: Request) {
    void this.addNetworkEntry(request)
      .catch(() => {})
      .finally(() => this.startTimes.delete(request));
  }

  private async addNetworkEntry(request: Request) {
    const startedAt = this.startTimes.get(request) ?? Date.now();
    const response = await request.response();
    const entry: ObservedRequest = {
      url: request.url(),
      path: new URL(request.url()).pathname,
      method: request.method(),
      type: request.resourceType(),
      durationMs: Date.now() - startedAt,
      status: response?.status() ?? null,
    };
    if (this.saveBodies) Object.assign(entry, await this.readBodies(request, response));

    const maskedEntry = this.mask.maskDeep(entry);
    this.logs.network.push(maskedEntry);
    this.listeners.onRequest?.(maskedEntry);
  }

  private async readBodies(request: Request, response: Response | null) {
    const bodies: Pick<ObservedRequest, 'requestBody' | 'responseBody'> = {
      requestBody: this.truncateBody(request.postData() || ''),
    };
    const isText = response && /json|^text\//.test(response.headers()['content-type'] || '');
    if (isText) bodies.responseBody = this.truncateBody(await response.text().catch(() => ''));
    return bodies;
  }

  private truncateBody(body: string) {
    return this.mask.maskText(body).slice(0, MAX_BODY_LENGTH);
  }
}

function consoleLevel(type: string): ConsoleEntry['level'] {
  if (type === 'error') return 'error';
  return type === 'warning' ? 'warn' : 'info';
}

/** "http://host/src/app.js?v=1:72:11" -> "src/app.js:72" */
function shortenSourcePosition(rawPosition: string) {
  const match = rawPosition.match(/https?:\/\/[^/\s]+\/([^\s?:)]*)(?:\?[^:\s)]*)?:(\d+)/);
  if (!match) return rawPosition.trim().slice(0, 120);
  const [, file, line] = match;
  return (file || 'page') + ':' + line;
}
