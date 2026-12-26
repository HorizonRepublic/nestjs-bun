import { AsyncResource } from 'node:async_hooks';

import { Logger } from '@nestjs/common';

import type { WsSendCallback } from '../types/message.ts';
import type { QueueSocket, WaitingCallback } from '../types/socket.ts';
import type { BacklogWatch } from './backlog-watch.ts';

/** What goes to one client: counts how much of it has left, and tells those who wait for that. */
export class Outbox {
  private static readonly logger = new Logger(Outbox.name);

  private readonly waiting: WaitingCallback[] = [];

  // Whose message has left, or is lost
  private readonly settled: [WsSendCallback, Error | undefined][] = [];

  // Some may be missed, which only makes a callback late
  private joined = 0;
  private sent = 0;
  private lastSize = 0;

  // Of whoever has stopped reading from the client until it has read more
  private whenRead: (() => void) | null = null;

  public constructor(
    private readonly socket: Pick<QueueSocket, 'getBufferedAmount' | 'send'>,
    private readonly watch: BacklogWatch,
  ) {}

  /** Bytes that wait until the client reads. */
  public get size(): number {
    return this.socket.getBufferedAmount();
  }

  /** Whether anything waited when it was last looked at; asking Bun costs more. */
  public get isBehind(): boolean {
    return this.lastSize > 0;
  }

  /** All bytes that were seen to join those that wait. */
  public get joinedSize(): number {
    return this.joined;
  }

  /** How many messages it was given. */
  public get sentCount(): number {
    return this.sent;
  }

  /** Gives the status of Bun: 0 for a message that is lost, below 0 for one that waits. */
  public send(payload: string | Bun.BufferSource, compress?: boolean): number {
    const wasBehind = this.isBehind;

    this.sent++;

    // Before it too: with as much sent as is read, nothing would seem to leave
    if (wasBehind) this.look();

    const status =
      compress === undefined ? this.socket.send(payload) : this.socket.send(payload, compress);

    if (status < 0 || wasBehind) this.look();
    if (this.waiting.length > 0) this.settleSoon();

    return status;
  }

  /** All bytes that were seen to leave so far. */
  public look(): number {
    const { size } = this;

    this.joined += Math.max(0, size - this.lastSize);
    this.lastSize = size;

    return this.joined - size;
  }

  /** Never within `send()`: one that sends the next message would call itself without an end. */
  public callSoon(callback: WsSendCallback, error?: Error): void {
    // In the context of its own handler: others may have sent before it
    this.queueCall(AsyncResource.bind(callback), error);
  }

  private queueCall(callback: WsSendCallback, error?: Error): void {
    this.settled.push([callback, error]);

    if (this.settled.length > 1) return;

    setImmediate(() => {
      this.callSettled();
    });
  }

  // In the order of the messages, whatever became of each
  private callSettled(): void {
    for (const [callback, error] of this.settled.splice(0)) Outbox.call(callback, error);
  }

  /** Once the client has read all that waits now. */
  public callOnceRead(callback: WsSendCallback): void {
    this.look();

    // In the context of the handler that sends, not in that of the event that tells it is out
    this.waiting.push({ callback: AsyncResource.bind(callback), end: this.joined });
    this.watch.add(this);
  }

  /** Calls back often, as long as the client is not read from; null ends it. */
  public follow(whenRead: (() => void) | null): void {
    this.whenRead = whenRead;
    if (whenRead !== null) this.watch.add(this);
  }

  /** Whether somebody still waits for the client. */
  public check(): boolean {
    this.settle();
    this.whenRead?.();

    return this.waiting.length > 0 || this.whenRead !== null;
  }

  /** The client has read a part of what waits. */
  public settle(): void {
    this.look();

    // Behind those of earlier messages, whose turn has not come yet
    if (this.settled.length > 0) {
      this.settleSoon();

      return;
    }

    for (const callback of this.takeRead()) Outbox.call(callback);
  }

  // Within a send(): Bun hardly tells that a client reads while more is sent to it
  private settleSoon(): void {
    for (const callback of this.takeRead()) this.queueCall(callback);
  }

  private takeRead(): WsSendCallback[] {
    const left = this.joined - this.lastSize;
    const next = this.waiting.findIndex(({ end }) => end > left);

    return this.waiting
      .splice(0, next === -1 ? this.waiting.length : next)
      .map(({ callback }) => callback);
  }

  /**
   * The connection is over. Without an error it closes after what waits, so all of that is on its way.
   * Not at once, as it may be within a send(); but before "close", which comes in the next tick too.
   */
  public release(error?: Error): void {
    for (const { callback } of this.waiting.splice(0)) this.settled.push([callback, error]);

    process.nextTick(() => {
      this.callSettled();
    });
  }

  // One that throws must not keep the others, or the "close" event, from coming
  private static call(callback: WsSendCallback, error?: Error): void {
    try {
      callback(...(error === undefined ? [] : [error]));
    } catch (failure) {
      Outbox.logger.error(failure);
    }
  }
}
