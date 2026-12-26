import type { RpcMethod, RpcParams, RpcResult, ServerMessage } from '@probe/contract';
import type { ReactNode } from 'react';

export class RpcFailure extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface Listener {
  message(serverMessage: ServerMessage): void;
  /** 'open' after every (re)connect: refetch state. */
  status(status: 'open' | 'lost'): void;
}

export interface ProbeClient {
  call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>>;
  connect(listener: Listener): void;
  now(): number;
  artifactUrl(sessionId: string, file: string): string;
  readRange(sessionId: string, file: string, offset: number, length: number): Promise<ArrayBuffer>;
  /** Live preview JPEGs of one tester. Never goes through React state. */
  watchTester(testerId: string, onFrame: (jpeg: Blob) => void): () => void;
  /** The mock draws its sample app instead of loading images. */
  picture?(file: string): ReactNode;
  /** The mock starts New session with the prototype's text. */
  draft?: { instructions: string };
}

let current: ProbeClient;
export const setClient = (probeClient: ProbeClient): void => {
  current = probeClient;
};

export const client = (): ProbeClient => current;
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
