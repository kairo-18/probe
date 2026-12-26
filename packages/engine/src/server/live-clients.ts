import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import type { ClientMessage, ServerMessage } from '@probe/contract';

/** A client that is this far behind misses preview frames. */
const MAX_BUFFERED_BYTES = 1e6;

/** The connected apps: they hear every change, and see the live view of the testers they ask for. */
export class LiveClients {
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: 65_536 });
  /** The testers each client watches. */
  private readonly watchedTesters = new Map<WebSocket, Set<string>>();

  accept(request: IncomingMessage, socket: Duplex, head: Buffer) {
    this.server.handleUpgrade(request, socket, head, (client) => {
      this.watchedTesters.set(client, new Set());
      client.on('close', () => this.watchedTesters.delete(client));
      client.on('error', () => client.terminate());
      client.on('message', (data) => this.handleMessage(client, data));
    });
  }

  broadcast(message: ServerMessage) {
    const json = JSON.stringify(message);
    for (const client of this.watchedTesters.keys()) if (client.readyState === WebSocket.OPEN) client.send(json);
  }

  /** Sends a frame as described at FRAME_HEADER_BYTES in the contract. */
  sendFrame(testerId: string, jpeg: Buffer) {
    for (const [client, testerIds] of this.watchedTesters) {
      const canReceive = client.readyState === WebSocket.OPEN && client.bufferedAmount < MAX_BUFFERED_BYTES;
      if (testerIds.has(testerId) && canReceive) client.send(Buffer.concat([Buffer.from(testerId), jpeg]));
    }
  }

  close() {
    for (const client of this.watchedTesters.keys()) client.terminate();
    this.server.close();
  }

  private handleMessage(client: WebSocket, data: RawData) {
    try {
      const message = JSON.parse((data as Buffer).toString()) as ClientMessage;
      if (message.type === 'preview') this.watchedTesters.set(client, new Set(message.testerIds));
    } catch {
      client.terminate();
    }
  }
}
