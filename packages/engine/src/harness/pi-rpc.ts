import { createLineSplitter } from '../shared/line-splitter.ts';
import type { HarnessProcess } from './harness-process.ts';

const REQUEST_TIMEOUT_MS = 15_000;

interface PendingRequest {
  resolve(data: any): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

/** PI's protocol: one JSON message per line, over stdin and stdout. */
export class PiRpc {
  private readonly process: HarnessProcess;
  private readonly onEvent: (event: any) => void;
  private readonly pending = new Map<string, PendingRequest>();
  private isStarting = true;

  /** `onEvent` receives every message that does not answer a request. */
  constructor(process: HarnessProcess, onEvent: (event: any) => void) {
    this.process = process;
    this.onEvent = onEvent;
    process.running.addEventListener('abort', this.rejectPending);
    process.starting.addEventListener('abort', this.rejectPending, { once: true });
    process.child.stdout.on(
      'data',
      createLineSplitter((line) => this.handleLine(line)),
    );
  }

  request(type: string, message?: string) {
    return new Promise<any>((resolve, reject) => {
      this.process.running.throwIfAborted();
      if (this.isStarting) this.process.starting.throwIfAborted();
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error(`PI request "${type}" timed out`));
      }, REQUEST_TIMEOUT_MS);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      this.process.child.stdin.write(JSON.stringify({ id, type, message }) + '\n');
    });
  }

  /** From here on, only the end of the process rejects requests. */
  ignoreStartupTimeout() {
    this.isStarting = false;
    this.process.starting.removeEventListener('abort', this.rejectPending);
  }

  private readonly rejectPending = () => {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(Error('PI stopped or timed out'));
    }
    this.pending.clear();
  };

  private handleLine(line: string) {
    const message = parseMessage(line);
    if (message === undefined) return;
    if (message.type === 'response') this.settleRequest(message);
    else this.onEvent(message);
  }

  private settleRequest(response: { id: string; success: boolean; data?: unknown; error?: string }) {
    const request = this.pending.get(response.id);
    if (!request) return;
    clearTimeout(request.timer);
    if (response.success) request.resolve(response.data);
    else request.reject(Error(response.error));
    this.pending.delete(response.id);
  }
}

function parseMessage(line: string): any {
  if (!line.trim()) return undefined;
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
