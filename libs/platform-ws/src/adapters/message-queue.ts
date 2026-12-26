import { AsyncResource } from 'node:async_hooks';

import type { WsMessageHandler } from '@nestjs/common';
import { Logger } from '@nestjs/common';

import { isObservable } from 'rxjs';
import type { Observable, Subscription } from 'rxjs';

import { Time } from '@nestjs-bun/platform/internal';

import type { WsMessage, WsMessageParser } from '../types/message.ts';
import type { QueueSocket } from '../types/socket.ts';
import type { Outbox } from './outbox.ts';
import type { WsLimits } from './utils/ws-limits.ts';

type QueueLimits = Pick<
  WsLimits,
  'maxConcurrentMessages' | 'maxSendBufferSize' | 'parse' | 'stalledSeconds'
>;

interface AnsweringClient {
  send(text: string, callback?: (error?: Error) => void): void;
}

type Handlers = ReadonlyMap<string, WsMessageHandler['callback']>;

/**
 * Hands the messages of one client to the handlers of its gateways and sends their answers.
 *
 * Why it holds a client back: it could otherwise fill the memory with what it does not wait for.
 */
export class MessageQueue {
  // Reading from a client stops while it leaves its answers unread and more than this waits for it
  private static readonly fullBuffer = 2 ** 20;
  private static readonly open = 1;

  private static readonly ignore = (): void => undefined;

  // An answer to a ping that takes longer has waited behind others
  private static readonly shortWayMs = 50;

  // Without reading, only a failed write tells that the client has left
  private static readonly pingMs: number = Time.toMs({ seconds: 5 });

  // The first check only starts to count: the client may have read just before it
  private static readonly notStalled = -MessageQueue.pingMs;

  private readonly logger = new Logger(MessageQueue.name);
  private readonly gateways: Handlers[] = [];
  private readonly streams = new Set<Subscription>();
  private waiting: (() => void)[] = [];
  private client: AnsweringClient | null = null;
  private plainSend: AnsweringClient['send'] | null = null;

  private readonly parse: WsMessageParser;
  private readonly limit: number;

  // Moves along instead of shift(), which costs more the longer the list is
  private nextWaiting = 0;
  private active = 0;

  // Of a send() that the application has replaced
  private pendingReplies = 0;
  private isHeld = false;

  // Where its last answer ends among all bytes that have waited for it
  private answersEnd = 0;
  private isStopped = false;
  private isFinished = false;
  private isSocketPaused = false;
  private pingTimer: Timer | undefined;

  // Since the client has last read something of what waits for it, while it is paused
  private stalledMs = MessageQueue.notStalled;
  private lastLeft = 0;

  // Of the ping before the goodbye
  private lastProbe: string | null = null;
  private probedAt = 0;
  private hasProbedAgain = false;
  private answeredMs: number | null = null;

  public constructor(
    private readonly socket: QueueSocket,
    private readonly limits: QueueLimits,
    private readonly outbox: Outbox,
  ) {
    this.parse = limits.parse;
    this.limit = limits.maxConcurrentMessages;
  }

  /** An application may replace send() of its client, which then has to see the answers too. */
  public answerThrough(client: AnsweringClient, plainSend: AnsweringClient['send']): void {
    this.client = client;
    this.plainSend = plainSend;
  }

  /** No handler runs or waits. */
  public get isIdle(): boolean {
    return this.active === 0 && this.pendingReplies === 0 && !this.hasWaiting();
  }

  /** The server closes, or the client has left. */
  public get isEnding(): boolean {
    return this.isStopped;
  }

  /** By the application, not because the client is behind. */
  public get isOnHold(): boolean {
    return this.isHeld;
  }

  /** The client gets a goodbye next: what its handlers still have to say comes too late. */
  public finish(): void {
    this.isFinished = true;
    this.dropWaiting();
  }

  /**
   * Whether the client has got all that was sent to it. Only its pong tells: closing the server cuts
   * what the system still has.
   */
  public checkRead(): boolean {
    if (this.outbox.size > 0) return false;

    // Or its pong would not be read
    this.recheck();

    if (this.lastProbe === null) this.probe();
    if (this.answeredMs === null) return false;

    // With much before it, it does not tell yet how long the goodbye takes
    if (this.hasProbedAgain || this.answeredMs <= MessageQueue.shortWayMs) return true;

    this.hasProbedAgain = true;
    this.probe();

    return false;
  }

  private probe(): void {
    this.lastProbe = Bun.randomUUIDv7();
    this.probedAt = performance.now();
    this.answeredMs = null;
    this.socket.ping(this.lastProbe);
  }

  /** How long its last pong took. */
  public get answerMs(): number {
    return this.answeredMs ?? 0;
  }

  /** Whether it is the answer to that ping: the client has read all that was sent before it. */
  public hearPong(payload: Buffer): boolean {
    if (this.lastProbe === null || payload.toString() !== this.lastProbe) return false;

    this.answeredMs ??= performance.now() - this.probedAt;

    return true;
  }

  public get isPaused(): boolean {
    return this.isSocketPaused;
  }

  private hasWaiting(): boolean {
    return this.nextWaiting < this.waiting.length;
  }

  /** Gateways that share a server each bring their handlers. */
  public bind(handlers: Handlers): void {
    this.gateways.push(handlers);
  }

  public push(message: WsMessage): void {
    if (this.isStopped || this.socket.readyState !== MessageQueue.open) return;

    if (this.active < this.limit && !this.hasWaiting()) {
      this.handle(message);

      return;
    }

    // In the context it came in, not in that of the handler it waits for
    const scope = new AsyncResource(MessageQueue.name);

    this.waiting.push(() => {
      scope.runInAsyncScope(() => {
        this.handle(message);
      });
    });

    this.updatePause();
  }

  /** Takes no more messages; those it has are still handled. */
  public stop(): void {
    this.isStopped = true;
  }

  /** The client has left: nobody waits for the answers. */
  public abandon(): void {
    this.stop();
    this.stopPinging();
    this.outbox.follow(null);
    this.dropWaiting();
  }

  private dropWaiting(): void {
    this.waiting = [];
    this.nextWaiting = 0;

    for (const stream of this.streams) this.endStream(stream);
  }

  // One that fails to clean up must not keep the others, or handleDisconnect(), from it
  private endStream(stream: Subscription): void {
    try {
      stream.unsubscribe();
    } catch (error) {
      this.logger.error(error);
    }
  }

  /** The client has read a part of what waits for it. */
  public catchUp(): void {
    this.stalledMs = MessageQueue.notStalled;
    this.recheck();
  }

  private recheck(): void {
    if (this.isSocketPaused) this.updatePause();
  }

  // Not for what the application sends by itself: the client may ask to stop just that
  private awaitReading(): void {
    this.outbox.look();
    this.answersEnd = this.outbox.joinedSize;
    this.updatePause();
  }

  // Counted, not one callback for each: a stream may have a million answers
  private hasUnread(): boolean {
    return (
      this.answersEnd > 0 &&
      this.outbox.size > MessageQueue.fullBuffer &&
      this.outbox.look() < this.answersEnd
    );
  }

  /** For one that has missed a message, and must not go on; Bun drops it only while it is not paused. */
  public dropClient(): void {
    this.logger.warn(
      `A client was dropped, as more than "maxSendBufferSize" (${this.limits.maxSendBufferSize} bytes) waited for it.`,
    );

    this.socket.terminate();
  }

  public hold(): void {
    this.isHeld = true;
    this.updatePause();
  }

  public release(): void {
    this.isHeld = false;
    this.updatePause();
  }

  private updatePause(): void {
    const shouldPause = this.isHeld || this.hasWaiting() || this.hasUnread();

    if (shouldPause === this.isSocketPaused || this.socket.readyState !== MessageQueue.open) return;

    this.isSocketPaused = shouldPause;

    if (shouldPause) {
      this.socket.pause();
      this.stalledMs = MessageQueue.notStalled;
      this.lastLeft = this.outbox.look();

      this.outbox.follow(() => {
        this.recheck();
      });

      this.pingTimer = setInterval(() => {
        this.watchPaused();
      }, MessageQueue.pingMs).unref();
    } else {
      this.stopPinging();
      this.outbox.follow(null);
      this.socket.resume();
    }
  }

  // Bun looks neither for idle clients nor, on Linux, for those that have left while it does not read
  private watchPaused(): void {
    const { stalledSeconds, maxSendBufferSize } = this.limits;
    const left = this.outbox.look();
    const isStalled = this.outbox.isBehind && left === this.lastLeft;

    this.lastLeft = left;
    this.stalledMs = isStalled ? this.stalledMs + MessageQueue.pingMs : MessageQueue.notStalled;

    if (stalledSeconds === 0 || this.stalledMs < stalledSeconds * Time.second) this.socket.ping();
    else if (this.outbox.size > maxSendBufferSize) this.dropClient();
    else this.socket.terminate();
  }

  private stopPinging(): void {
    clearInterval(this.pingTimer);
  }

  private handle(message: WsMessage): void {
    // Such as those of GraphQL, which listens to the client itself
    if (this.gateways.length === 0) return;

    const event = this.read(message);

    if (!event) return;

    // Each gateway gets data of its own, as with WsAdapter: one may change what it was given
    let own: typeof event | null = event;

    for (const handlers of this.gateways) {
      const callback = handlers.get(event.event);

      if (callback === undefined) continue;

      own ??= this.read(message) ?? event;
      void this.run(callback, own.data, event.event);
      own = null;
    }
  }

  private read(message: WsMessage): ReturnType<WsMessageParser> {
    try {
      return this.parse(message);
    } catch (error) {
      this.logger.error(error);

      return null;
    }
  }

  private async run(
    callback: WsMessageHandler['callback'],
    data: unknown,
    event: string,
  ): Promise<void> {
    this.active++;

    const joinedBefore = this.outbox.joinedSize;

    try {
      const answer: unknown = await callback(data, event);

      if (isObservable(answer)) await this.follow(answer);
      else this.reply(answer);
    } catch (error) {
      // A filter that throws again, or an answer that is no JSON
      this.logger.error(error);
    }

    // What a filter or the handler has sent by itself is an answer too
    if (this.outbox.joinedSize > joinedBefore) this.checkUnread();

    this.active--;
    this.startWaiting();
  }

  private follow(answers: Observable<unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
      const stream = answers.subscribe({
        next: (answer) => {
          this.replyInStream(answer);
        },
        error: reject,
      });

      this.streams.add(stream);

      stream.add(() => {
        this.streams.delete(stream);
        resolve();
      });

      // It may have left while the handler was busy
      if (!this.takesAnswers()) stream.unsubscribe();
    });
  }

  // An error thrown to RxJS would end the process
  private replyInStream(answer: unknown): void {
    try {
      this.reply(answer);
    } catch (error) {
      this.logger.error(error);
    }
  }

  private takesAnswers(): boolean {
    return !this.isFinished && this.socket.readyState === MessageQueue.open;
  }

  private reply(answer: unknown): void {
    if (answer === undefined || answer === null || !this.takesAnswers()) return;

    const text: unknown = JSON.stringify(answer);

    // A function gives no JSON
    if (typeof text !== 'string') return;

    if (this.client !== null && this.client.send !== this.plainSend) {
      this.replyThrough(this.client, text);

      return;
    }

    const status = this.outbox.send(text);

    if (status === 0) this.dropClient();
    if (status < 0) this.checkUnread();
  }

  // It may send later: until it calls back, the client still waits for an answer
  private replyThrough(client: AnsweringClient, text: string): void {
    let isPending = true;

    this.pendingReplies++;

    const settle = (): void => {
      if (isPending) this.pendingReplies--;

      isPending = false;
    };

    try {
      client.send(text, settle);
    } catch (error) {
      settle();

      throw error;
    }

    this.checkUnread();
  }

  private checkUnread(): void {
    if (this.outbox.size > MessageQueue.fullBuffer) this.awaitReading();
  }

  private startWaiting(): void {
    if (!this.hasWaiting()) return;

    while (this.active < this.limit && this.hasWaiting()) {
      const handle = this.waiting[this.nextWaiting];

      // Or its message would stay in memory until all the others are handled
      this.waiting[this.nextWaiting++] = MessageQueue.ignore;
      handle?.();
    }

    if (!this.hasWaiting()) {
      this.waiting = [];
      this.nextWaiting = 0;
    }

    this.updatePause();
  }
}
