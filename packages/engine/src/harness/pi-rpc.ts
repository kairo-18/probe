import { createLineSplitter } from '../shared/line-splitter.ts';
import type { HarnessProcess } from './harness-process.ts';

interface PendingRequest {
  resolve(data: any): void;
  reject(error: Error): void;
}

/** PI's protocol: one JSON message per line, over stdin and stdout. */
export class PiRpc {
  private readonly process: HarnessProcess;
  private readonly onEvent: (event: any) => void;
  private readonly pending = new Map<string, PendingRequest>();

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
      const id = crypto.randomUUID();
      this.pending.set(id, { resolve, reject });
      this.process.child.stdin.write(JSON.stringify({ id, type, message }) + '\n');
    });
  }

  /** From here on, only the end of the process rejects requests. */
  ignoreStartupTimeout() {
    this.process.starting.removeEventListener('abort', this.rejectPending);
  }

  private readonly rejectPending = () => {
    for (const request of this.pending.values()) request.reject(Error('PI stopped or timed out'));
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
    if (response.success) request?.resolve(response.data);
    else request?.reject(Error(response.error));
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
