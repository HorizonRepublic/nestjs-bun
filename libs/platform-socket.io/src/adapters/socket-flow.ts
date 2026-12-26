import { AsyncResource } from 'node:async_hooks';

import { Logger } from '@nestjs/common';

import type { EngineClient, SocketData } from '../types/engine.ts';

/**
 * Tells an application how fast a WebSocket client reads, by `transport.writable` and "drain" of
 * `socket.conn`, as engine.io does.
 *
 * Why: the engine takes every write for done at once. It still hands all of them to Bun, whose limits
 * end a client that falls too far behind.
 */
export class SocketFlow {
  private static readonly logger = new Logger(SocketFlow.name);

  private static readonly drain = 'drain';
  private static readonly closed = 'closed';

  // The engine asks "writable" as well, before it hands over what is to be sent
  private isHandingOver = false;
  private isBehind = false;

  // Counted while the client is behind: all bytes that have waited, and those that do now
  private joined = 0;
  private lastSize = 0;

  private tell: (() => void) | null = null;
  private tellAt = 0;

  private constructor(private readonly socket: Pick<Bun.ServerWebSocket, 'getBufferedAmount'>) {}

  /** For a transport that has just got its socket. */
  public static watch(socket: Bun.ServerWebSocket<SocketData>): void {
    const { data } = socket;
    const flow = new SocketFlow(socket);
    let isOpen = data.transport.writable;

    data.flow = flow;

    Object.defineProperty(data.transport, 'writable', {
      configurable: true,
      enumerable: true,
      get: () => isOpen && flow.takesMore,
      set: (value: boolean) => {
        isOpen = value;
      },
    });
  }

  private get takesMore(): boolean {
    return this.isHandingOver || !(this.isBehind || this.tell !== null);
  }

  /** Gives the status of Bun: below 0 when something waits, above when nothing does. */
  public send(hand: () => number): number {
    // Before it too: with as much sent as is read, nothing would seem to leave
    if (this.isBehind) this.look();

    const status = hand();

    if (status > 0) this.isBehind = false;
    else if (status < 0) {
      this.isBehind = true;
      this.look();
    }

    return status;
  }

  private look(): void {
    const size = this.socket.getBufferedAmount();

    this.joined += Math.max(0, size - this.lastSize);
    this.lastSize = size;
    if (this.tell !== null && this.joined - size >= this.tellAt) this.tellSoon();
  }

  /** Bun has sent a part of what waits. */
  public settle(): void {
    this.look();
    this.isBehind = this.lastSize > 0;
  }

  // Never within a write: a message with binary data goes out in parts, with nothing in between
  private tellSoon(): void {
    const { tell } = this;

    // Not behind any more for what it was told of, but still "not writable" until it is told
    this.tellAt = Infinity;

    setImmediate(() => {
      this.tell = null;

      // One of the application that fails must not end the process
      try {
        tell?.();
      } catch (error) {
        SocketFlow.logger.error(error);
      }
    });
  }

  /** Tells it once the client has read all that waits now. */
  public announce(tell: () => void): void {
    if (this.tell !== null) return;

    // In the context of the handler that sends, not in that of the event that tells it is out
    this.tell = AsyncResource.bind(tell);
    this.tellAt = this.joined;

    if (!this.isBehind) this.tellSoon();
  }

  /** Lets the client of the engine write through the flow of its socket, once it has one. */
  public static guide(client: EngineClient): void {
    const flush = client.flush.bind(client);
    const emit = client.emitReserved.bind(client);

    client.flush = (): void => {
      const flow = client.transport.socket?.data.flow;

      if (flow) flow.handOver(flush);
      else flush();
    };

    client.emitReserved = (event, ...values): unknown => {
      const flow = client.transport.socket?.data.flow;

      if (event !== SocketFlow.drain || !flow) return emit(event, ...values);
      if (client.listeners(SocketFlow.drain).length === 0) return false;

      flow.announce(() => {
        if (client.readyState !== SocketFlow.closed) emit(SocketFlow.drain);
      });

      return true;
    };
  }

  public handOver(flush: () => void): void {
    this.isHandingOver = true;

    try {
      flush();
    } finally {
      this.isHandingOver = false;
    }
  }
}
