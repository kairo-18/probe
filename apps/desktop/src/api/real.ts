import { FRAME_HEADER_BYTES, type ClientMessage, type RpcMethod, type RpcParams, type RpcResponse, type RpcResult, type ServerMessage } from '@probe/contract';
import { RpcFailure, type Listener, type ProbeClient } from './client.ts';

export interface Endpoint { url: string; token: string }

export class EngineClient implements ProbeClient {
  #at: Endpoint;
  #ws: WebSocket | null = null;
  #listener: Listener | null = null;
  #retry = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #watch = new Map<string, Set<(jpeg: Blob) => void>>();
  #sent = '';

  constructor(at: Endpoint) { this.#at = { ...at, url: at.url.replace(/\/$/, '') }; }

  async call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>> {
    let res: Response;
    try {
      res = await fetch(this.#at.url + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + this.#at.token }, body: JSON.stringify({ method, params }) });
    } catch {
      throw new RpcFailure('unreachable', 'Probe’s engine did not answer. It may be restarting.');
    }
    let body: RpcResponse<M>;
    try { body = (await res.json()) as RpcResponse<M>; } catch { throw new RpcFailure('http-' + res.status, 'The engine answered with an error (' + res.status + ').'); }
    if (!body.ok) throw new RpcFailure(body.error.code, body.error.message);
    return body.result;
  }

  connect(l: Listener): void { this.#listener = l; this.#open(); }
  /** The shell restarted the engine at a new address. */
  moveTo(at: Endpoint): void {
    this.#at = { ...at, url: at.url.replace(/\/$/, '') };
    this.#retry = 0;
    clearTimeout(this.#timer);
    const old = this.#ws;
    this.#ws = null;
    old?.close();
    if (this.#listener) this.#open();
  }

  #open(): void {
    const ws = new WebSocket(this.#at.url.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(this.#at.token));
    this.#ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { if (this.#ws !== ws) return; this.#retry = 0; this.#sent = ''; this.#subscribe(); this.#listener?.status('open'); };
    ws.onmessage = (e) => {
      if (this.#ws !== ws) return;
      if (typeof e.data === 'string') { this.#listener?.message(JSON.parse(e.data) as ServerMessage); return; }
      const buf = e.data as ArrayBuffer;
      const id = String.fromCharCode(...new Uint8Array(buf, 0, FRAME_HEADER_BYTES));
      const to = this.#watch.get(id);
      if (to?.size) { const jpeg = new Blob([new Uint8Array(buf, FRAME_HEADER_BYTES)], { type: 'image/jpeg' }); for (const cb of to) cb(jpeg); }
    };
    ws.onclose = () => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.#listener?.status('lost');
      this.#timer = setTimeout(() => this.#open(), Math.min(5000, 300 * 2 ** this.#retry++));
    };
  }

  #subscribe(): void {
    const testerIds = [...this.#watch.keys()].sort(), key = testerIds.join();
    if (this.#ws?.readyState !== WebSocket.OPEN || key === this.#sent) return;
    this.#sent = key;
    this.#ws.send(JSON.stringify({ type: 'preview', testerIds } satisfies ClientMessage));
  }
  watchTester(id: string, cb: (jpeg: Blob) => void): () => void {
    const set = this.#watch.get(id) ?? new Set();
    this.#watch.set(id, set.add(cb));
    queueMicrotask(() => this.#subscribe());
    return () => { set.delete(cb); if (!set.size && this.#watch.get(id) === set) this.#watch.delete(id); queueMicrotask(() => this.#subscribe()); };
  }

  now(): number { return Date.now(); }
  artifactUrl(sessionId: string, file: string): string {
    return this.#at.url + '/artifacts/' + encodeURIComponent(sessionId) + '/' + file.split('/').map(encodeURIComponent).join('/') + '?token=' + encodeURIComponent(this.#at.token);
  }
  async readRange(sessionId: string, file: string, offset: number, length: number): Promise<ArrayBuffer> {
    const res = await fetch(this.artifactUrl(sessionId, file), { headers: { range: `bytes=${offset}-${offset + length - 1}` } });
    if (!res.ok) throw new RpcFailure('http-' + res.status, 'The recording could not be read.');
    const buf = await res.arrayBuffer();
    // A server that ignores Range sends the whole file.
    return res.status === 200 ? buf.slice(offset, offset + length) : buf;
  }
}
