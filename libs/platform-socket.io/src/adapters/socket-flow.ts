import { AsyncResource } from 'node:async_hooks';

import { Logger } from '@nestjs/common';

import type { EngineClient, SocketData } from '../types/engine.ts';

type Sent = Parameters<Bun.ServerWebSocket['send']>[0];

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

  // One for all clients: a timer for each write would cost more than the write
  private static turn = 0;
  private static isCounting = false;

  // Writes of one turn that the application was not told of
  private untoldIn: number | null = null;
  private untoldCount = 0;

  // The same, with somebody who listens: a loop that asks "writable" ends, as with engine.io
  private isAwaited = false;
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
    return this.isHandingOver || !(this.isAwaited || this.checkBehind());
  }

  /** Gives the status of Bun: below 0 when something waits, above when nothing does. */
  public send(
    write: (data: Sent, compress: boolean) => number,
    data: Sent,
    compress: boolean,
  ): number {
    // Before it too: with as much sent as is read, nothing would seem to leave
    if (this.isBehind) this.look();

    const status = write(data, compress);

    if (status > 0) this.isBehind = false;
    else if (status < 0) {
      this.isBehind = true;
      this.look();
    }

    return status;
  }

  // Within a message handler Bun takes a write for done, and may find later that it has to wait
  private checkBehind(): boolean {
    if (!this.isBehind && this.socket.getBufferedAmount() > 0) {
      this.isBehind = true;
      this.look();
    }

    return this.isBehind;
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

  /** Something was written; whoever listens is told once the client has read it. */
  public noteWrite(isHeard: boolean, tell: () => void): void {
    const turn = SocketFlow.countTurn();

    this.untoldCount = turn === this.untoldIn ? this.untoldCount + 1 : 1;
    this.untoldIn = turn;
    this.isAwaited = isHeard;
    if (isHeard) this.promise(tell);
  }

  private static countTurn(): number {
    if (!SocketFlow.isCounting) {
      SocketFlow.isCounting = true;

      setImmediate(() => {
        SocketFlow.isCounting = false;
        SocketFlow.turn++;
      });
    }

    return SocketFlow.turn;
  }

  /** For somebody who begins to listen only now. */
  public promiseLate(tell: () => void): void {
    if (this.isLateNews || this.checkBehind()) this.promise(tell);
  }

  // As with engine.io, where the second write of a turn waits for the first; one alone may be that
  // with which Socket.IO welcomes a client
  private get isLateNews(): boolean {
    return this.untoldIn === SocketFlow.turn && this.untoldCount > 1;
  }

  private promise(tell: () => void): void {
    if (this.tell !== null) return;

    // In the context of the handler that sends, not in that of the event that tells it is out
    this.tell = AsyncResource.bind(tell);
    this.awaitReading();
  }

  private awaitReading(): void {
    const isBehind = this.checkBehind();

    this.tellAt = this.joined;
    if (!isBehind) this.tellSoon();
  }

  // Never within a write: a message with binary data goes out in parts, with nothing in between
  private tellSoon(): void {
    const wasBehind = this.isBehind;

    this.tellAt = Infinity;

    setImmediate(() => {
      // What was written in the same turn has filled the socket
      if (!wasBehind && this.checkBehind()) this.awaitReading();
      else this.tellNow();
    });
  }

  private tellNow(): void {
    const { tell } = this;

    this.tell = null;
    this.isAwaited = false;

    this.untoldIn = null;

    // One of the application that fails must not end the process
    try {
      tell?.();
    } catch (error) {
      SocketFlow.logger.error(error);
    }
  }

  /** Lets the client of the engine write through the flow of its socket, once it has one. */
  public static guide(client: EngineClient): void {
    const flush = client.flush.bind(client);
    const emit = client.emitReserved.bind(client);
    const on = client.on.bind(client);

    const isHeard = (): boolean => client.listeners(SocketFlow.drain).length > 0;

    const tell = (): void => {
      if (client.readyState === SocketFlow.closed) return;

      try {
        emit(SocketFlow.drain);
      } finally {
        if (isHeard()) client.transport.socket?.data.flow?.promiseLate(tell);
      }
    };

    client.flush = (): void => {
      const flow = client.transport.socket?.data.flow;

      if (flow) flow.handOver(flush);
      else flush();
    };

    client.emitReserved = (event, ...values): unknown => {
      const flow = client.transport.socket?.data.flow;

      if (event !== SocketFlow.drain || !flow) return emit(event, ...values);

      flow.noteWrite(isHeard(), tell);

      return true;
    };

    // once() goes through it too
    client.on = (event, listener): unknown => {
      const result = on(event, listener);

      if (event === SocketFlow.drain) client.transport.socket?.data.flow?.promiseLate(tell);

      return result;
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
