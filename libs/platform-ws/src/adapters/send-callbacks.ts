import { AsyncResource } from 'node:async_hooks';

import { Logger } from '@nestjs/common';

import type { WsSendCallback } from '../types/message.ts';
import type { WaitingCallback } from '../types/socket.ts';

/** The callbacks of what goes to one client: each runs once its message has left, or is lost. */
export class SendCallbacks {
  private static readonly logger = new Logger(SendCallbacks.name);

  private readonly waiting: WaitingCallback[] = [];

  // Whose message has left, or is lost
  private readonly settled: [WsSendCallback, Error | undefined][] = [];

  // All bytes that were seen to join the buffer. Some may be missed, which only makes a callback late
  private joined = 0;

  private lastBuffered = 0;

  /** Never within `send()`: one that sends the next message would call itself without an end. */
  public callSoon(callback: WsSendCallback, error?: Error): void {
    // In the context of its own handler: others may have sent before it
    this.settled.push([AsyncResource.bind(callback), error]);

    if (this.settled.length > 1) return;

    setImmediate(() => {
      this.callSettled();
    });
  }

  // In the order of the messages, whatever became of each
  private callSettled(): void {
    for (const [callback, error] of this.settled.splice(0)) SendCallbacks.call(callback, error);
  }

  /** For a message that waits as the last one in a buffer of so many bytes. */
  public callOnceRead(callback: WsSendCallback, buffered: number): void {
    this.watch(buffered);

    // In the context of the handler that sends, not in that of the event that tells it is out
    this.waiting.push({ callback: AsyncResource.bind(callback), end: this.joined });
  }

  /** The client has read a part of the buffer. */
  public settle(buffered: number): void {
    if (this.waiting.length === 0) return;

    this.watch(buffered);

    const left = this.joined - buffered;
    const next = this.waiting.findIndex(({ end }) => end > left);

    const read = this.waiting.splice(0, next === -1 ? this.waiting.length : next);

    for (const { callback } of read) SendCallbacks.call(callback);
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

  private watch(buffered: number): void {
    this.joined += Math.max(0, buffered - this.lastBuffered);
    this.lastBuffered = buffered;
  }

  // One that throws must not keep the others, or the "close" event, from coming
  private static call(callback: WsSendCallback, error?: Error): void {
    try {
      callback(...(error === undefined ? [] : [error]));
    } catch (failure) {
      SendCallbacks.logger.error(failure);
    }
  }
}
