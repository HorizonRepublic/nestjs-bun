import { AsyncResource } from 'node:async_hooks';

import { isObservable } from 'rxjs';
import type { Observable } from 'rxjs';

import type { IoClient, IoMessageHandler, MessageRules } from '../types/messages.ts';

type Acknowledge = ReturnType<MessageRules['mapPayload']>['ack'];

/** A message that waits for its turn, and the one after it. */
interface WaitingMessage {
  readonly values: readonly unknown[];
  readonly scope: AsyncResource;
  next: WaitingMessage | null;
}

/** What the queue asks of the client whose messages it holds. */
interface MessageSource {
  readonly isOver: boolean;
  follow(answers: Observable<unknown>, next: (answer: unknown) => void): Promise<void>;
}

/**
 * Runs one handler for the messages of one client and sends its answers.
 *
 * Why it has two limits: Socket.IO cannot stop reading, so a client could fill the memory.
 */
export class EventQueue {
  private active = 0;
  private waiting = 0;

  // A list, as an array with a moving start would never shrink while the client keeps sending
  private first: WaitingMessage | null = null;
  private last: WaitingMessage | null = null;
  private isStarting = false;

  public constructor(
    private readonly client: IoClient,
    private readonly source: MessageSource,
    private readonly handler: IoMessageHandler,
    private readonly rules: MessageRules,
  ) {}

  public push(values: readonly unknown[]): void {
    // Nothing waits while there is a free slot
    if (this.active < this.rules.maxConcurrentMessages) void this.handle(values);
    else if (this.waiting < this.rules.maxWaitingMessages) this.append(values);
    else this.rules.onOverflow(this.handler.message);
  }

  /** The client has left: what waits is not handled. */
  public clear(): void {
    this.first = null;
    this.last = null;
    this.waiting = 0;
  }

  private append(values: readonly unknown[]): void {
    // In the context it came in, not in that of the handler it waits for
    const message = { values, scope: new AsyncResource(EventQueue.name), next: null };

    if (this.last === null) this.first = message;
    else this.last.next = message;

    this.last = message;
    this.waiting++;
  }

  private async handle(values: readonly unknown[]): Promise<void> {
    this.active++;

    try {
      const { data, ack } = this.rules.mapPayload(values.length > 1 ? values : values[0]);
      const answer: unknown = await this.handler.callback(data, ack);

      if (isObservable(answer)) {
        await this.source.follow(answer, (value) => {
          this.reply(value, ack);
        });
      } else {
        this.reply(answer, ack);
      }
    } catch (error) {
      // A filter that throws again; after the client has left nobody misses the answer
      if (!this.source.isOver) this.rules.logger.error(error);
    }

    this.active--;
    this.startWaiting();
  }

  private reply(answer: unknown, ack: Acknowledge): void {
    if (answer === undefined || answer === null || this.source.isOver) return;

    // Thrown to RxJS, or by a deeply nested answer, it would end the process
    try {
      const message: { event?: string; data?: unknown } = answer;

      if (message.event) this.client.emit(message.event, message.data);
      else if (!this.handler.isAckHandledManually && typeof ack === 'function') ack(answer);
    } catch (error) {
      this.rules.logger.error(error);
    }
  }

  // A loop, as handlers may end at once and the client decides how many wait
  private startWaiting(): void {
    if (this.isStarting) return;

    this.isStarting = true;

    while (this.first !== null && this.active < this.rules.maxConcurrentMessages) {
      const { values, scope, next } = this.first;

      this.first = next;
      this.last = next === null ? null : this.last;
      this.waiting--;

      scope.runInAsyncScope(() => {
        void this.handle(values);
      });
    }

    this.isStarting = false;
  }
}
