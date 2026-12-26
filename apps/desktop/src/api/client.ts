import type { RpcMethod, RpcParams, RpcResult, ServerMessage } from '@probe/contract';
import type { ReactNode } from 'react';

export class RpcFailure extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
export interface Listener {
  message(m: ServerMessage): void;
  /** 'open' after every (re)connect: refetch state. */
  status(s: 'open' | 'lost'): void;
}
export interface ProbeClient {
  call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>>;
  connect(l: Listener): void;
  now(): number;
  artifactUrl(sessionId: string, file: string): string;
  readRange(sessionId: string, file: string, offset: number, length: number): Promise<ArrayBuffer>;
  /** Live preview JPEGs of one tester. Never goes through React state. */
  watchTester(testerId: string, cb: (jpeg: Blob) => void): () => void;
  /** The mock draws its sample app instead of loading images. */
  picture?(file: string): ReactNode;
  /** The mock starts New session with the prototype's text. */
  draft?: { text: string };
}

let current: ProbeClient;
export const setClient = (c: ProbeClient): void => { current = c; };
export const client = (): ProbeClient => current;
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
