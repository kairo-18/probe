import { WebSocket } from 'ws';

const CONNECT_TIMEOUT_MS = 10_000;
const ANSWER_TIMEOUT_MS = 5000;
const NOTE_BINDING = 'probeNote';

/** Something that happened in the main process, for the tester and the recording. */
export interface MainProcessNote {
  level: 'info' | 'warn' | 'error';
  text: string;
}

interface Answer {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}

interface ConsoleCall {
  type: string;
  args: { value?: string | number | boolean | null; description?: string }[];
}

/** Runs code in the main process of an Electron app, over the debugging port of its Node.js. */
export class MainProcess {
  private readonly socket: WebSocket;
  private readonly pending = new Map<number, PromiseWithResolvers<Record<string, unknown>>>();
  private readonly paused = Promise.withResolvers<void>();
  private readonly onNote: (note: MainProcessNote) => void;
  private lastId = 0;

  private constructor(socket: WebSocket, onNote: (note: MainProcessNote) => void) {
    this.socket = socket;
    this.onNote = onNote;
    socket.on('message', (data: Buffer) => {
      const parsed = parseJson(data.toString());
      if (parsed && typeof parsed === 'object') this.receive(parsed);
    });
    socket.on('error', () => {});
    socket.on('close', () => this.rejectAll());
  }

  /** The app was started with --inspect-brk: it waits before its first line until `resume`. */
  static async connect(address: string, onNote: (note: MainProcessNote) => void) {
    const socket = new WebSocket(address, { handshakeTimeout: CONNECT_TIMEOUT_MS });
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    const mainProcess = new MainProcess(socket, onNote);
    await mainProcess.send('Runtime.enable');
    await mainProcess.send('Runtime.addBinding', { name: NOTE_BINDING });
    await mainProcess.send('Debugger.enable');
    await mainProcess.send('Runtime.runIfWaitingForDebugger');
    await withTimeout(mainProcess.paused.promise, 'The app did not start.');
    return mainProcess;
  }

  /** Runs a function that needs nothing from around it. It gets the electron module first. */
  async evaluate<Result>(code: string, ...args: unknown[]): Promise<Result> {
    const electron = `process.getBuiltinModule('module').createRequire(process.execPath)('electron')`;
    const { result, exceptionDetails } = (await this.send('Runtime.evaluate', {
      expression: `(${code})(${[electron, ...args.map((value) => JSON.stringify(value))].join(', ')})`,
      returnByValue: true,
    })) as { result: { value?: unknown }; exceptionDetails?: { exception?: { description?: string } } };
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? 'Failed in the main process');
    return result.value as Result;
  }

  async resume() {
    await this.send('Debugger.resume');
    await this.send('Debugger.disable');
  }

  close() {
    this.socket.terminate();
  }

  private send(method: string, params: Record<string, unknown> = {}) {
    const id = ++this.lastId;
    const answer = Promise.withResolvers<Record<string, unknown>>();
    this.pending.set(id, answer);
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ id, method, params }));
    else answer.reject(Error('The app has quit.'));
    return withTimeout(answer.promise, 'The main process of the app does not answer.').finally(() =>
      this.pending.delete(id),
    );
  }

  private receive({ id, method, params, result, error }: Answer) {
    if (id !== undefined) {
      const answer = this.pending.get(id);
      if (error) answer?.reject(Error(error.message));
      else answer?.resolve(result ?? {});
    } else if (method === 'Debugger.paused') this.paused.resolve();
    else if (method === 'Runtime.bindingCalled' && params?.name === NOTE_BINDING) {
      const note = parseMainProcessNote(params.payload);
      if (note) this.onNote(note);
    } else if (method === 'Runtime.consoleAPICalled') this.recordConsoleCall(params as unknown as ConsoleCall);
  }

  private recordConsoleCall({ type, args }: ConsoleCall) {
    const text = args.map((part) => String(part.value ?? part.description ?? '')).join(' ');
    const level = type === 'error' ? 'error' : type === 'warning' ? 'warn' : 'info';
    this.onNote({ level, text: 'Main process: ' + text });
  }

  private rejectAll() {
    for (const answer of this.pending.values()) answer.reject(Error('The app has quit.'));
  }
}

function withTimeout<Value>(promise: Promise<Value>, message: string): Promise<Value> {
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => timeout.reject(Error(message)), ANSWER_TIMEOUT_MS);
  return Promise.race([promise, timeout.promise]).finally(() => clearTimeout(timer));
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseMainProcessNote(payload: unknown): MainProcessNote | null {
  if (typeof payload !== 'string') return null;
  const parsed = parseJson(payload);
  if (!parsed || typeof parsed !== 'object') return null;
  const { level, text } = parsed as Record<string, unknown>;
  if ((level !== 'info' && level !== 'warn' && level !== 'error') || typeof text !== 'string') return null;
  return { level, text };
}
