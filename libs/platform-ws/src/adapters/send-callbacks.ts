import { AsyncResource } from 'node:async_hooks';

import { Logger } from '@nestjs/common';

import type { WsSendCallback } from '../types/message.ts';
import type { WaitingCallback } from '../types/socket.ts';

/** The callbacks of what goes to one client: each runs once its message has left, or is lost. */
export class SendCallbacks {
  private static readonly logger = new Logger(SendCallbacks.name);

  private readonly waiting: WaitingCallback[] = [];

  // All bytes that were seen to join the buffer. Some may be missed, which only makes a callback late
  private joined = 0;

  /** While Bun takes a message, which may close the connection. */
  public isSending = false;
  private lastBuffered = 0;

  /** Never within `send()`: one that sends the next message would call itself without an end. */
  public callSoon(callback: WsSendCallback, error?: Error): void {
    setImmediate(() => {
      SendCallbacks.call(callback, error);
    });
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

  /** The connection closes after what waits, so all of it is on its way: as with "ws", no failure. */
  public release(): void {
    // Before the "close" event, which comes in the next tick too
    for (const { callback } of this.waiting.splice(0)) {
      process.nextTick(() => {
        SendCallbacks.call(callback);
      });
    }
  }

  /** The client has gone. At once, as "close" comes next; but not within a send() that was too much. */
  public fail(error: Error): void {
    for (const { callback } of this.waiting.splice(0)) {
      if (this.isSending) this.callSoon(callback, error);
      else SendCallbacks.call(callback, error);
    }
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
