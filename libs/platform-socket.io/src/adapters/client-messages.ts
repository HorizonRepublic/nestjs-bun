import type { Observable } from 'rxjs';
import { Subject, takeUntil } from 'rxjs';

import type { IoClient, IoMessageHandler, MessageRules } from '../types/messages.ts';
import { EventQueue } from './event-queue.ts';
import { RepeatedBinary } from './utils/repeated-binary.ts';

/** Hands the messages of one client to the handlers of its gateways, until it leaves. */
export class ClientMessages {
  private readonly left = new Subject<void>();
  private readonly queues: EventQueue[] = [];
  private hasLeft = false;

  public constructor(
    private readonly client: IoClient,
    private readonly rules: MessageRules,
  ) {
    client.once('disconnect', () => {
      this.end();
    });
  }

  /** Nobody waits for an answer any more. */
  public get isOver(): boolean {
    return this.hasLeft;
  }

  /** Gateways that share a server each bring their handlers. */
  public bind(handlers: readonly IoMessageHandler[]): void {
    for (const handler of handlers) {
      const queue = new EventQueue(this.client, this, handler, this.rules);

      this.queues.push(queue);

      this.client.on(handler.message, (...values: unknown[]) => {
        if (this.accepts(handler.message, values)) queue.push(values);
      });
    }
  }

  private accepts(message: unknown, values: readonly unknown[]): boolean {
    if (this.hasLeft) return false;

    try {
      if (!RepeatedBinary.isIn(values)) return true;

      this.drop(`"${String(message)}" message refers to the same binary data more than once`);
    } catch (error) {
      // Such as more objects than a set holds
      this.rules.logger.error(error);
      this.drop(`"${String(message)}" message could not be checked`);
    }

    return false;
  }

  private drop(reason: string): void {
    try {
      if (!this.client.connected) return;

      this.rules.logger.warn(`Disconnecting a client whose ${reason}`);
      this.client.disconnect(true);
    } catch (error) {
      // Such as that of a disconnect hook, which would end the process here
      this.rules.logger.error(error);
    }
  }

  /** Resolves once the stream has ended or the client has left. */
  public follow(answers: Observable<unknown>, next: (answer: unknown) => void): Promise<void> {
    if (this.hasLeft) return Promise.resolve();

    return new Promise((resolve, reject) => {
      answers.pipe(takeUntil(this.left)).subscribe({ next, error: reject, complete: resolve });
    });
  }

  private end(): void {
    this.hasLeft = true;

    for (const queue of this.queues) queue.clear();

    this.left.next();
  }
}
