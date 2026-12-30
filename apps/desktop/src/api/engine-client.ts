import {
  type ClientMessage,
  FRAME_HEADER_BYTES,
  type RpcMethod,
  type RpcParams,
  type RpcResponse,
  type RpcResult,
  type ServerMessage,
} from '@probe/contract';
import { type Listener, type ProbeClient, RpcFailure } from './client.ts';

const FIRST_RETRY_MS = 300;
const LONGEST_RETRY_MS = 5000;

export interface Endpoint {
  url: string;
  token: string;
}
type FrameListener = (jpeg: Blob) => void;

/** Talks to a running engine: requests over HTTP, pushes and live frames over a socket that reconnects by itself. */
export class EngineClient implements ProbeClient {
  #endpoint: Endpoint;
  #listener: Listener | null = null;
  #socket: WebSocket | null = null;
  #failedConnects = 0;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #frameListeners = new Map<string, Set<FrameListener>>();
  /** The testers whose frames were asked for last, to avoid asking again. */
  #subscribedTesters = '';

  constructor(endpoint: Endpoint) {
    this.#endpoint = withoutTrailingSlash(endpoint);
  }

  async call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>> {
    const response = await this.#postRpc(method, params);
    const answer = await parseAnswer<M>(response);
    if (!answer.ok) throw new RpcFailure(answer.error.code, answer.error.message);
    return answer.result;
  }

  async #postRpc(method: RpcMethod, params: unknown): Promise<Response> {
    const { url, token } = this.#endpoint;
    try {
      return await fetch(url + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify({ method, params }),
      });
    } catch {
      throw new RpcFailure('unreachable', 'Probe’s engine did not answer. It may be restarting.');
    }
  }

  // ---------- socket ----------

  connect(listener: Listener): void {
    this.#listener = listener;
    this.#openSocket();
  }

  /** The shell restarted the engine at a new address. */
  moveTo(endpoint: Endpoint): void {
    this.#endpoint = withoutTrailingSlash(endpoint);
    this.#failedConnects = 0;
    clearTimeout(this.#reconnectTimer);
    const oldSocket = this.#socket;
    this.#socket = null;
    oldSocket?.close();
    if (this.#listener) this.#openSocket();
  }

  #openSocket(): void {
    const { url, token } = this.#endpoint;
    const socket = new WebSocket(url.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(token));
    socket.binaryType = 'arraybuffer';
    this.#socket = socket;
    /** False once another socket has taken over: late events of this one no longer count. */
    const isCurrent = () => this.#socket === socket;

    socket.onopen = () => {
      if (!isCurrent()) return;
      this.#failedConnects = 0;
      this.#subscribedTesters = '';
      this.#subscribeToFrames();
      this.#listener?.status('open');
    };
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (!isCurrent()) return;
      if (typeof data === 'string') {
        try {
          this.#listener?.message(JSON.parse(data) as ServerMessage);
        } catch {
          // Ignore malformed frames rather than crashing the UI event loop.
        }
      } else this.#deliverFrame(data);
    };
    socket.onclose = () => {
      if (!isCurrent()) return;
      this.#socket = null;
      this.#listener?.status('lost');
      const delay = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.#failedConnects++);
      this.#reconnectTimer = setTimeout(() => this.#openSocket(), delay);
    };
  }

  // ---------- live frames ----------

  watchTester(testerId: string, onFrame: FrameListener): () => void {
    const listeners = this.#frameListeners.get(testerId) ?? new Set();
    this.#frameListeners.set(testerId, listeners.add(onFrame));
    // Later, so that changing from one tester to another sends one message.
    queueMicrotask(() => this.#subscribeToFrames());
    return () => {
      listeners.delete(onFrame);
      if (!listeners.size && this.#frameListeners.get(testerId) === listeners) this.#frameListeners.delete(testerId);
      queueMicrotask(() => this.#subscribeToFrames());
    };
  }

  #subscribeToFrames(): void {
    const testerIds = [...this.#frameListeners.keys()].sort();
    const wanted = testerIds.join();
    if (this.#socket?.readyState !== WebSocket.OPEN || wanted === this.#subscribedTesters) return;
    this.#subscribedTesters = wanted;
    this.#socket.send(JSON.stringify({ type: 'preview', testerIds } satisfies ClientMessage));
  }

  /** The format is described at FRAME_HEADER_BYTES in the contract. */
  #deliverFrame(data: ArrayBuffer): void {
    if (data.byteLength < FRAME_HEADER_BYTES) return;
    const testerId = String.fromCharCode(...new Uint8Array(data, 0, FRAME_HEADER_BYTES));
    const listeners = this.#frameListeners.get(testerId);
    if (!listeners?.size) return;
    const jpeg = new Blob([new Uint8Array(data, FRAME_HEADER_BYTES)], { type: 'image/jpeg' });
    for (const onFrame of listeners) onFrame(jpeg);
  }

  // ---------- recordings ----------

  artifactUrl(sessionId: string, file: string): string {
    const { url, token } = this.#endpoint;
    const path = [sessionId, ...file.split('/')].map(encodeURIComponent).join('/');
    return `${url}/artifacts/${path}?token=${encodeURIComponent(token)}`;
  }

  async readRange(sessionId: string, file: string, offset: number, length: number): Promise<ArrayBuffer> {
    if (length <= 0 || offset < 0) return new ArrayBuffer(0);
    const response = await fetch(this.artifactUrl(sessionId, file), {
      headers: { range: `bytes=${offset}-${offset + length - 1}` },
    });
    if (!response.ok) throw new RpcFailure('http-' + response.status, 'The recording could not be read.');
    const bytes = await response.arrayBuffer();
    // A server that ignores Range sends the whole file.
    return response.status === 200 ? bytes.slice(offset, offset + length) : bytes;
  }

  now(): number {
    return Date.now();
  }
}

const withoutTrailingSlash = ({ url, token }: Endpoint): Endpoint => ({ url: url.replace(/\/$/, ''), token });

async function parseAnswer<M extends RpcMethod>(response: Response): Promise<RpcResponse<M>> {
  try {
    return (await response.json()) as RpcResponse<M>;
  } catch {
    throw new RpcFailure('http-' + response.status, 'The engine answered with an error (' + response.status + ').');
  }
}
