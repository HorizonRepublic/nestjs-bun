import { Writable } from 'node:stream';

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

  /** Null when the client gets no body, as for HEAD: the parts are then dropped. */
  public readonly stream: ReadableStream<Uint8Array> | null;
  private controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  private takeNext: (() => void) | null = null;
  private hasParts = false;

  public constructor(
    isSent: boolean,
    private readonly onLast: () => void,
  ) {
    super();
    this.stream = isSent ? this.openStream() : null;
  }

  public override _write(part: Uint8Array, _encoding: string, callback: () => void): void {
    const { controller } = this;

    controller?.enqueue(part);
    this.hasParts = true;

    // A client that reads slowly holds back the source, not our memory
    if (controller !== null && (controller.desiredSize ?? 0) <= 0) {
      this.takeNext = callback;
    } else {
      callback();
    }
  }

  public override _final(callback: () => void): void {
    this.onLast();
    this.controller?.close();
    callback();
  }

  // Cuts the connection, or half an answer would look complete
  public override _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    if (!this.writableFinished) this.cut();

    callback(error);
  }

  private cut(): void {
    const { controller } = this;

    if (controller === null) return;

    // Bun drops the parts it still has, so they get a moment to leave
    const error = (): void => {
      controller.error();
    };

    if (this.hasParts) setTimeout(error, ResponseBody.lastPartMs);
    else error();
  }

  private openStream(): ReadableStream<Uint8Array> {
    return new ReadableStream({
      start: (controller): void => {
        this.controller = controller;
      },
      pull: (): void => {
        const { takeNext } = this;

        this.takeNext = null;
        takeNext?.();
      },
    });
  }
}
