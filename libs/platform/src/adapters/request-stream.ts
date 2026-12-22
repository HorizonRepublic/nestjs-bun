import { Readable } from 'node:stream';

import { BodyReader } from '../body-parser/body-reader.ts';
import { RequestAbortedError } from '../errors/request-aborted.error.ts';
import type { RequestServer } from '../types/request.ts';
import type { AnyListener } from '../types/response.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import { BunHttpServer } from './bun-http-server.ts';
import { LazyBase } from './utils/lazy-base.ts';

const LazyReadable: typeof Readable = LazyBase.skipConstructor(Readable);

/**
 * The request as Node's stream of its body, for libraries such as multer.
 *
 * Why: Node's own Readable brings pipe(), events and errors as libraries know them.
 * It is set up at its first use, as most requests are never read this way.
 */
export abstract class RequestStream extends LazyReadable {
  // The events that also come when the client leaves while nobody reads the body
  private static readonly lastEvents: ReadonlySet<unknown> = new Set(['close', 'aborted', 'error']);
  private static readonly abortedEvent = 'aborted';
  private static readonly errorEvent = 'error';
  private static readonly stateProperty = '_readableState';

  private parts: AsyncIterator<Uint8Array> | null = null;
  private isFollowed = false;

  public abstract readonly res: BunHttpResponse;

  public constructor(
    public readonly webRequest: Request,
    protected readonly server: RequestServer,
  ) {
    super();
  }

  /** Every method of a Readable asks for it first, which is when we become one. */
  public get _readableState(): unknown {
    Reflect.apply(Readable, this, []);

    // A parser has read the body: libraries see a stream at its end
    if (this.webRequest.bodyUsed) this.readable = false;

    // Our own property by now, no longer this getter
    return Reflect.get(this, RequestStream.stateProperty);
  }

  public set _readableState(value: unknown) {
    Object.defineProperty(this, RequestStream.stateProperty, { value, writable: true });
  }

  /** Whether middleware or a library reads the body as a stream, so no parser can. */
  public get isStreamed(): boolean {
    return this.parts !== null;
  }

  /** Whether the whole body is in. */
  public get complete(): boolean {
    const { webRequest } = this;

    return this.isStreamed
      ? this.readableEnded
      : webRequest.bodyUsed || !BodyReader.isExpected(webRequest);
  }

  /** Whether the client left before its answer. */
  public get aborted(): boolean {
    return this.webRequest.signal.aborted;
  }

  public override on(event: string | symbol, listener: AnyListener): this {
    super.on(event, listener);

    if (!this.isFollowed && RequestStream.lastEvents.has(event)) this.followResponse();

    return this;
  }

  public override addListener(event: string | symbol, listener: AnyListener): this {
    return this.on(event, listener);
  }

  public override _read(): void {
    void this.readPart();
  }

  public override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    const isCut = !this.readableEnded && !this.res.writableFinished;

    if (isCut) {
      this.emit(RequestStream.abortedEvent);
      this.res.destroy();
    }

    // As in Node: an error nobody listens for must not end the process
    callback(this.listenerCount(RequestStream.errorEvent) > 0 ? error : null);
  }

  // A request that nobody reads ends with its answer
  private followResponse(): void {
    this.isFollowed = true;

    this.res.once('close', () => {
      this.destroy(this.res.writableFinished ? undefined : new RequestAbortedError());
    });
  }

  private async readPart(): Promise<void> {
    this.parts ??= this.openBody();

    if (this.parts === null) {
      this.push(null);

      return;
    }

    try {
      // A limit for each part: a large upload may take long, a silent client may not
      this.server.timeout(this.webRequest, BunHttpServer.bodyTimeout);

      const { done, value } = await this.parts.next();

      // The handler may take its time; once it has answered, the connection only idles
      this.server.timeout(this.webRequest, this.res.writableEnded ? BunHttpServer.idleTimeout : 0);

      this.push(done === true ? null : BodyReader.viewAsBuffer(value));
    } catch {
      this.destroy(new RequestAbortedError());
    }
  }

  // Null without a body, or when a parser has read it
  private openBody(): AsyncIterator<Uint8Array> | null {
    const { body, bodyUsed } = this.webRequest;

    return body === null || bodyUsed ? null : body[Symbol.asyncIterator]();
  }
}
