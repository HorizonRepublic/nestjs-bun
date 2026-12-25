import type { Subscriber } from 'rxjs';
import { Observable, takeUntil } from 'rxjs';

import type { IoClient, IoMessageHandler, MessageRules } from '../types/messages.ts';
import { EventQueue } from './event-queue.ts';
import { RepeatedBinary } from './utils/repeated-binary.ts';

/** A handler with what listens for its messages. */
interface BoundHandler {
  readonly message: string;
  readonly queue: EventQueue;
  listener(this: void, ...values: unknown[]): void;
}

/** Hands the messages of one client to the handlers of its gateways, until it leaves. */
export class ClientMessages {
  private readonly bound: BoundHandler[] = [];

  // A Subject looks through all its streams for each one that ends, and a client may open many
  private readonly streams = new Set<Subscriber<void>>();

  private readonly left = new Observable<void>((stream) => {
    this.streams.add(stream);

    return (): void => {
      this.streams.delete(stream);
    };
  });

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

      const listener = (...values: unknown[]): void => {
        if (this.accepts(handler.message, values)) queue.push(values);
      };

      this.bound.push({ message: handler.message, queue, listener });
      this.client.on(handler.message, listener);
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

    for (const { message, queue, listener } of this.bound) {
      this.client.off(message, listener);
      queue.clear();
    }

    for (const stream of this.streams) stream.next();
  }
}
