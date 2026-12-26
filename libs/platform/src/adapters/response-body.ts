import { AsyncLocalStorage } from 'node:async_hooks';
import { Writable } from 'node:stream';

import { StreamClosedError } from '../errors/stream-closed.error.ts';
import { TimeLimits } from './utils/time-limits.ts';

/**
 * The body of an answer sent in parts, as Bun reads it.
 *
 * Why: Node's own Writable brings "drain", "finish" and errors as libraries know them.
 *
 * Bun 1.5 drops the Content-Length of a stream that is not over at once, and sends it chunked:
 * https://github.com/oven-sh/bun/issues/10507
 */
export class ResponseBody extends Writable {
  private static readonly lastPartMs = 1;

  private static readonly runHere = (act: () => void): void => {
    act();
  };

  // Of small parts, which are copied
  private static readonly heldSize = 2 ** 16;

  // Until it is known how the body goes out; null from then on
  private held: Uint8Array[] | null = [];
  private opening: NodeJS.Immediate | null = null;
  private controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  private takeNext: ((error?: Error) => void) | null = null;
  private size = 0;

  /** Called when the client has taken a part that others wait behind. */
  public onTake: (() => void) | null = null;

  // Of the last write() or end(): Bun asks for more in the context that opened the stream
  private runInScope: (act: () => void) => void = ResponseBody.runHere;

  /** `send` gets the body once, whole or as a stream; null when the client gets none, as for HEAD. */
  public constructor(
    private readonly send:
      | ((body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>) => void)
      | null,
  ) {
    super();
    if (send === null) this.held = null;
  }

  /** Whether the client gets a body: else the parts are dropped. */
  public get isSent(): boolean {
    return this.send !== null;
  }

  /** Sends what there is, and the rest as it comes. */
  public open(): void {
    const { held } = this;

    if (held === null) return;

    this.stopHolding();

    const stream = this.openStream();

    for (const part of held) this.controller?.enqueue(part);

    this.send?.(stream);
  }

  private stopHolding(): void {
    this.held = null;
    if (this.opening !== null) clearImmediate(this.opening);
  }

  // The writer may reuse the bytes, so they are copied
  private hold(held: Uint8Array[], part: Uint8Array): void {
    held.push(Buffer.from(part));

    this.opening ??= setImmediate(() => {
      this.open();
    });
  }

  /** Whether a client may take long for what has been written so far. */
  public get isLarge(): boolean {
    return TimeLimits.isLargeSize(this.size + this.writableLength);
  }

  /** What follows from this call, such as "drain" and "finish", sees the store of its caller. */
  public keepScope(): ReturnType<typeof AsyncLocalStorage.snapshot> {
    const scope = AsyncLocalStorage.snapshot();

    this.runInScope = scope;

    return scope;
  }

  public override _write(
    part: Uint8Array,
    _encoding: string,
    callback: (error?: Error) => void,
  ): void {
    const { held } = this;

    this.size += part.byteLength;

    if (held !== null && this.size <= ResponseBody.heldSize) {
      this.hold(held, part);
      callback();

      return;
    }

    this.open();

    const { controller } = this;

    controller?.enqueue(part);

    // A client that reads slowly holds back the source, not our memory
    if (controller !== null && (controller.desiredSize ?? 0) <= 0) {
      this.takeNext = callback;
    } else {
      callback();
    }
  }

  public override _final(callback: () => void): void {
    const { held } = this;

    if (held === null) this.controller?.close();
    else {
      this.stopHolding();
      this.send?.(Buffer.concat(held));
    }

    callback();
  }

  // Cuts the connection, or half an answer would look complete
  public override _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    if (!this.writableFinished) {
      this.open();
      this.cut();
    }

    // Whoever waits to write the next part would wait for ever
    this.releaseNext(error ?? new StreamClosedError());

    callback(error);
  }

  private cut(): void {
    const { controller } = this;

    if (controller === null) return;

    // Bun drops the parts it still has, so they get a moment to leave
    const error = (): void => {
      controller.error();
    };

    if (this.size > 0) setTimeout(error, ResponseBody.lastPartMs);
    else error();
  }

  private releaseNext(error?: Error): void {
    const { takeNext } = this;

    this.takeNext = null;
    takeNext?.(error);
  }

  private openStream(): ReadableStream<Uint8Array> {
    return new ReadableStream(
      {
        start: (controller): void => {
          this.controller = controller;
        },
        pull: (): void => {
          try {
            if (this.takeNext !== null) this.onTake?.();

            this.runInScope(() => {
              this.releaseNext();
            });
          } catch (error) {
            // An error of the application: here it would end this stream without a trace
            queueMicrotask(() => {
              throw error;
            });
          }
        },
      },

      // Asks for the next part only once Bun is done with the last, whose bytes the writer may reuse
      { highWaterMark: 0 },
    );
  }
}
