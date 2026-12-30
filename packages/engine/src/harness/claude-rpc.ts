import { createLineSplitter } from '../shared/line-splitter.ts';
import type { HarnessProcess } from './harness-process.ts';

interface PendingControl {
  resolve: (data: any) => void;
  reject: (error: Error) => void;
}

/** Claude Code's stream-json protocol: JSONL over stdin and stdout with `control_request` / `control_response`. */
export class ClaudeRpc {
  private readonly process: HarnessProcess;
  private readonly onEvent: (event: any) => void;
  private readonly pending = new Map<string, PendingControl>();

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

  request(subtype: string) {
    return new Promise<any>((resolve, reject) => {
      this.process.running.throwIfAborted();
      const requestId = crypto.randomUUID();
      this.pending.set(requestId, { resolve, reject });
      const payload = { type: 'control_request', request_id: requestId, request: { subtype } };
      this.process.child.stdin.write(JSON.stringify(payload) + '\n');
    });
  }

  sendUserMessage(text: string) {
    this.process.running.throwIfAborted();
    this.process.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
  }

  /** From here on, only the end of the process rejects requests. */
  ignoreStartupTimeout() {
    this.process.starting.removeEventListener('abort', this.rejectPending);
  }

  private readonly rejectPending = () => {
    for (const item of this.pending.values()) item.reject(Error('Claude Code stopped or timed out'));
    this.pending.clear();
  };

  private handleLine(line: string) {
    const message = parseJsonLine(line);
    if (!message) return;
    if (message.type === 'control_response') this.settleControl(message.response);
    else this.onEvent(message);
  }

  private settleControl(response: any) {
    const requestId = response?.request_id;
    const request = this.pending.get(requestId);
    if (!request) return;
    this.pending.delete(requestId);
    if (response.subtype === 'success') request.resolve(response.response);
    else request.reject(Error(response.error || 'Claude Code control request failed'));
  }
}

function parseJsonLine(line: string): any {
  if (!line.trim()) return undefined;
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
