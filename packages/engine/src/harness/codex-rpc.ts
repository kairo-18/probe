import { createLineSplitter } from '../shared/line-splitter.ts';
import type { HarnessProcess } from './harness-process.ts';

interface PendingRequest {
  resolve: (data: any) => void;
  reject: (error: Error) => void;
}

/** Codex app-server protocol: JSON-RPC 2.0 over stdin and stdout, one message per line. */
export class CodexRpc {
  private readonly process: HarnessProcess;
  private readonly onNotification: (method: string, params: any) => void;
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 1;

  constructor(process: HarnessProcess, onNotification: (method: string, params: any) => void) {
    this.process = process;
    this.onNotification = onNotification;
    process.running.addEventListener('abort', this.rejectPending);
    process.starting.addEventListener('abort', this.rejectPending, { once: true });
    process.child.stdout.on(
      'data',
      createLineSplitter((line) => this.handleLine(line)),
    );
  }

  request(method: string, params?: unknown) {
    return new Promise<any>((resolve, reject) => {
      this.process.running.throwIfAborted();
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.writeMessage({ id, method, params });
    });
  }

  notify(method: string, params?: unknown) {
    this.process.running.throwIfAborted();
    this.writeMessage(params === undefined ? { method } : { method, params });
  }

  /** From here on, only the end of the process rejects requests. */
  ignoreStartupTimeout() {
    this.process.starting.removeEventListener('abort', this.rejectPending);
  }

  private writeMessage(message: unknown) {
    this.process.child.stdin.write(JSON.stringify(message) + '\n');
  }

  private readonly rejectPending = () => {
    for (const request of this.pending.values()) request.reject(Error('Codex stopped or timed out'));
    this.pending.clear();
  };

  private handleLine(line: string) {
    const message = parseMessage(line);
    if (!message) return;
    if (message.method !== undefined && message.id !== undefined && message.id !== null) {
      // Allow Probe's own MCP server if Codex asks for approval; deny all shell, file and other client requests.
      if (message.method === 'mcpServer/elicitation/request' && message.params?.serverName === 'probe') {
        this.writeMessage({ id: message.id, result: { action: 'accept' } });
      } else {
        this.writeMessage({ id: message.id, error: { code: -32601, message: 'Probe denies client requests' } });
      }
      return;
    }
    if (message.id !== undefined && message.id !== null) this.settleRequest(message);
    else if (typeof message.method === 'string') this.onNotification(message.method, message.params);
  }

  private settleRequest(response: { id: number; result?: unknown; error?: { message?: string } }) {
    const request = this.pending.get(response.id);
    if (!request) return;
    this.pending.delete(response.id);
    if (response.error) request.reject(Error(response.error.message || 'Codex request failed'));
    else request.resolve(response.result);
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
