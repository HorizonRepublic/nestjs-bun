import { Readable } from 'node:stream';

import { Logger } from '@nestjs/common';

import { BodyReader } from '../body-parser/body-reader.ts';
import { RequestAbortedError } from '../errors/request-aborted.error.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import type { RequestServer, RequestSettings } from '../types/request.ts';
import type { AnyListener } from '../types/response.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import { HttpHeader } from './utils/http-header.ts';
import { LazyBase } from './utils/lazy-base.ts';
import { PartSearch } from './utils/part-search.ts';
import { TimeLimits } from './utils/time-limits.ts';

const LazyReadable: typeof Readable = LazyBase.skipConstructor(Readable);

/**
 * The request as Node's stream of its body, for libraries such as multer.
 *
 * Why: Node's own Readable brings pipe(), events and errors as libraries know them.
 * It is set up at its first use, as most requests are never read this way.
 */
export abstract class RequestStream extends LazyReadable {
  private static readonly logger = new Logger(RequestStream.name);
  private static readonly lostBody =
    'The rest of a request body was dropped, as its response was sent first; read it to the end before the reply.';

  // The events that also come when the client leaves while nobody reads the body
  private static readonly lastEvents: ReadonlySet<unknown> = new Set([
    'end',
    'close',
    'aborted',
    'error',
  ]);
  private static readonly abortedEvent = 'aborted';
  private static readonly errorEvent = 'error';
  private static readonly stateProperty = '_readableState';

  private static readonly endEvent = 'end';
  private static readonly closeEvent = 'close';

  private bodyParts: AsyncIterator<Uint8Array> | null = null;
  private isParsed = false;

  // Refused by a parser: the client may still send the rest, and its error has to go out as the answer
  private isDropped = false;

  // What a parser reads by itself right now: one who listens late gets it as well
  private parsing: Promise<Uint8Array> | null = null;
  private isFollowed = false;
  private isLostWithAnswer = false;
  private isLossTold = false;

  // Then the time limit is that of the client, whatever the answer does
  protected awaitsPart = false;
  private isLimitedWhole = false;
  private isCut = false;

  /**
   * Whether the headers announce a body.
   *
   * @internal
   */
  public expectsBody = false;

  /**
   * The bytes of the body that have come, whoever has read them.
   *
   * @internal
   */
  public receivedSize = 0;

  /**
   * Whether a parser has refused the body: no later one may take it.
   *
   * @internal
   */
  public isBodyRefused = false;

  /**
   * Whether its connection is a WebSocket by now, whose end is no failure of the request.
   *
   * @internal
   */
  public isUpgraded = false;

  // Left by Node's streams, so its answer still goes out
  protected isDetached = false;

  public abstract readonly res: BunHttpResponse;

  /** @internal */
  public constructor(
    public readonly webRequest: Request,
    protected readonly bunServer: RequestServer,
    protected readonly adapterSettings: RequestSettings,
  ) {
    super();
  }

  /**
   * By these two Node's streams know the request of a server. When a loop or a pipeline leaves it
   * early, they take its socket away before they destroy it, so that the client still gets an answer.
   *
   * @internal
   */
  public get _consuming(): boolean {
    return false;
  }

  /** @internal */
  public get _dumped(): boolean {
    return false;
  }

  /** Every method of a Readable asks for it first, which is when we become one. */
  public get _readableState(): unknown {
    Reflect.apply(Readable, this, []);

    if (this.isParsed || (this.webRequest.bodyUsed && this.parsing === null)) this.endStream();

    // Whoever asks "destroyed" or reads has to learn of a client that leaves, also without a listener
    if (this.webRequest.signal.aborted && !this.res.writableFinished && !this.isUpgraded) {
      this.leave();
    } else this.follow(RequestStream.closeEvent);

    // Our own property by now, no longer this getter
    return Reflect.get(this, RequestStream.stateProperty);
  }

  public set _readableState(value: unknown) {
    Object.defineProperty(this, RequestStream.stateProperty, { value, writable: true });
  }

  /**
   * Whether the connection has to end with the answer, as the application closes. Not while the client
   * still sends a large body: Bun would stop to read it, and the answer would be lost.
   *
   * @internal
   */
  public get isLast(): boolean {
    return this.adapterSettings.limits.endsConnections && !this.isSending;
  }

  /**
   * Whether middleware or a library reads the body as a stream.
   *
   * @internal
   */
  public get isStreamed(): boolean {
    return this.bodyParts !== null;
  }

  /**
   * Whether the client left before the end of a body that was read in part: the rest never comes.
   *
   * @internal
   */
  public get isLost(): boolean {
    return this.isStreamed && !this.readableEnded && this.webRequest.signal.aborted;
  }

  /**
   * Whether nothing is left for a parser: middleware or a library has read the body to its end.
   *
   * @internal
   */
  public get isTaken(): boolean {
    // An empty one ends without ever being opened
    const isRead = this.isSetUp && this.readableEnded;

    return isRead || (this.isStreamed ? this.destroyed : this.webRequest.bodyUsed);
  }

  /**
   * Runs once the file of the answer was read, or was not; it may be closed or deleted then.
   *
   * @internal
   */
  public callOnceSent(announce: (isSent: boolean) => void): void {
    const { whenRead } = this.bunServer;

    // Bun.serve opens it right after it has got the answer
    if (whenRead === undefined) setImmediate(announce, true);
    else void whenRead.then((isSent) => setImmediate(announce, isSent));
  }

  /**
   * Whether middleware, or a server in front, has set a body that no parser may replace.
   *
   * @internal
   */
  public isSet(body: unknown): boolean {
    return body !== undefined && body !== this.bunServer.unreadBody;
  }

  /** Whether the whole body is in. */
  public get complete(): boolean {
    const { webRequest } = this;

    // Lost, which the error has told: on-finished would wait for more for ever
    if (this.isLostWithAnswer || this.isDropped) return true;

    return this.isStreamed
      ? this.readableEnded
      : this.isTaken || !BodyReader.isExpected(webRequest);
  }

  /**
   * Whether the client may still be sending a large body, which nobody has read to its end.
   *
   * @internal
   */
  protected get isSending(): boolean {
    const isIn = this.isParsed || (this.isSetUp && this.readableEnded);

    // Of a refused body the client may still send the rest, though nobody reads it
    if (!this.expectsBody || (isIn && !this.isDropped)) return false;

    const length = this.webRequest.headers.get(HttpHeader.contentLength);

    return length === null || TimeLimits.isLargeSize(Number(length));
  }

  private get isSetUp(): boolean {
    return Object.hasOwn(this, RequestStream.stateProperty);
  }

  /** Whether the client left before its answer, or was dropped. */
  public get aborted(): boolean {
    return this.isCut || (this.webRequest.signal.aborted && !this.isUpgraded);
  }

  /**
   * Whether the body ends where its Content-Length says, as Bun.serve sees to.
   *
   * @internal
   */
  public get isMeasured(): boolean {
    return this.bunServer.whenRead === undefined;
  }

  /**
   * Whether somebody waits for the body, so that a parser has to share it.
   *
   * @internal
   */
  public get isShared(): boolean {
    // Not asked of a stream that is not set up yet: that would set it up
    return (
      this.isStreamed ||
      (this.isSetUp &&
        (this.readableFlowing !== null ||
          this.listenerCount('readable') > 0 ||
          this.listenerCount(RequestStream.endEvent) > 0))
    );
  }

  /**
   * For a parser that reads the body by itself, until finish().
   *
   * @internal
   */
  public lend(parsing: Promise<Uint8Array>): void {
    this.parsing = parsing;
    this.awaitsPart = true;

    // An answer that has begun already has lifted the limit
    if (this.res.headersSent) this.limitTime(this.adapterSettings.limits.body);
  }

  /**
   * For a parser that reads along with others: the body has one time limit as a whole, as for a
   * parser that reads by itself. With one for each part a client could take for ever.
   *
   * @internal
   */
  public async limitWhole<Body>(read: () => Promise<Body>): Promise<Body> {
    this.isLimitedWhole = true;
    this.awaitsPart = true;
    this.limitTime(this.adapterSettings.limits.body);

    // First of all: another listener may throw, and the parser would never hear of the end. The limit
    // then stays for one that nobody answers, but not for an answer under way
    this.prependOnceListener(RequestStream.endEvent, () => {
      this.isLimitedWhole = false;
      this.giveUp();
    });

    try {
      return await read();
    } finally {
      this.endLimit();
    }
  }

  private get hasReader(): boolean {
    return this.listenerCount('data') > 0 || this.listenerCount('readable') > 0;
  }

  private endLimit(): void {
    this.isLimitedWhole = false;

    // The rest of a refused body still goes to who listens, part by part
    this.awaitsPart = !this.readableEnded && !this.destroyed;
    this.limitTime(this.awaitsPart ? this.adapterSettings.limits.body : TimeLimits.none);
  }

  /**
   * The parser has refused the body, or lost it. Over TLS Bun does not always lift the limit by
   * itself once the body is in, and would cut a slow handler.
   *
   * @internal
   */
  public liftLimit(): void {
    // Of a shared body the rest may still be on its way to who listens
    if (!this.isShared) this.liftOverTls();
  }

  private liftOverTls(): void {
    // By the connection, whatever a proxy says of the client
    if (this.bunServer.protocol === 'https') this.limitTime(TimeLimits.none);
  }

  // The parser has refused the body, or lost it: nobody waits for more of it
  private giveUp(): void {
    this.awaitsPart = false;

    // Or a quiet answer in parts would be cut by the limit of a body that is in
    if (this.res.headersSent) this.limitTime(TimeLimits.none);
  }

  /**
   * The parser has refused the body, or lost it. What it has read is gone, and nothing follows:
   * whoever waits for the end before it answers, as "finalhandler" does, must not wait for ever.
   *
   * @internal
   */
  public refuse(): void {
    this.giveUp();

    if (this.parsing === null) {
      this.liftLimit();

      return;
    }

    // Also with listeners that came meanwhile: the parser has read it alone, so no part follows
    this.liftOverTls();

    if (this.webRequest.signal.aborted) return;

    this.isDropped = true;

    // Listeners that came meanwhile: a reader has to hear of the loss, before anybody answers; who
    // only waits for the end gets it, as on Node
    if (this.hasReader) this.destroy(new RequestAbortedError());
    else if (this.isShared) this.startIfIdle();
    else this.markParsed();
  }

  private markParsed(): void {
    this.parsing = null;
    this.isParsed = true;

    // One that nobody has used yet sees to it at its first use
    if (this.isSetUp) this.endStream();
  }

  /**
   * The parser has read the body: libraries see a stream at its end.
   *
   * @internal
   */
  public finish(): void {
    this.giveUp();
    this.liftOverTls();

    if (this.isShared) {
      this.startIfIdle();

      return;
    }

    this.markParsed();
  }

  /**
   * Somebody has read the body before the request came to us.
   *
   * @internal
   */
  public markRead(): void {
    this.isParsed = true;

    // Sets the stream up, by which parsers see that nothing is left
    Reflect.get(this, RequestStream.stateProperty);
  }

  public override pipe<Target extends NodeJS.WritableStream>(
    target: Target,
    options?: { end?: boolean },
  ): Target {
    PartSearch.improve(target);

    return super.pipe(target, options);
  }

  public override on(event: string | symbol, listener: AnyListener): this {
    super.on(event, listener);
    this.follow(event);

    return this;
  }

  public override addListener(event: string | symbol, listener: AnyListener): this {
    return this.on(event, listener);
  }

  public override prependListener(event: string | symbol, listener: AnyListener): this {
    super.prependListener(event, listener);
    this.follow(event);

    return this;
  }

  /** The time limit of the answer, which the parts of the body keep alive too; see the socket. */
  public setTimeout(milliseconds: number, callback?: () => void): this {
    this.res.socket.setTimeout(milliseconds, callback);

    return this;
  }

  public override _read(): void {
    this.readPart().catch((error: unknown) => {
      // A listener has thrown. As on Node nothing more is read, and an answer may still come from
      // elsewhere; without one the connection must not stay for good
      this.isLimitedWhole = false;
      this.awaitsPart = false;
      this.limitTime(this.res.headersSent ? TimeLimits.none : this.adapterSettings.limits.body);

      process.nextTick(() => {
        throw error;
      });
    });
  }

  public override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    // What a parser has read is over, unless the client has left before its answer
    const hasLeft = this.isParsed && this.webRequest.signal.aborted;
    const isOver = this.readableEnded && !hasLeft;

    const isRefused = this.isDropped && !this.webRequest.signal.aborted;

    this.isCut = !isOver && !isRefused && !this.res.writableFinished;

    if (this.isCut) {
      this.emit(RequestStream.abortedEvent);

      // A response nobody waits for has closed by itself, and may still be written to
      if (!this.isDetached && !this.res.destroyed) this.res.destroy();
    }

    // As in Node: an error nobody listens for must not end the process
    callback(this.listenerCount(RequestStream.errorEvent) > 0 ? error : null);
  }

  private endStream(): void {
    this.isParsed = true;
    this.readable = false;

    const state = Object(Reflect.get(this, RequestStream.stateProperty));

    // Or finished() would wait for a "close", which comes with the answer
    Object.assign(state, { autoDestroy: false, ended: true, endEmitted: true });
  }

  // The client was gone before anybody asked for the stream
  private leave(): void {
    if (!this.isParsed) {
      this.destroy(new RequestAbortedError());

      return;
    }

    // As on Node, a body that was read is no failure
    const state = Object(Reflect.get(this, RequestStream.stateProperty));

    Object.assign(state, { destroyed: true, closed: true, closeEmitted: true });
  }

  // A request that nobody reads ends with its answer
  private follow(event: string | symbol): void {
    if (this.isFollowed || !RequestStream.lastEvents.has(event)) return;

    this.isFollowed = true;

    this.res.once('close', () => {
      if (!this.isUpgraded) this.endWithAnswer();
    });
  }

  private endWithAnswer(): void {
    // A parser has it whole, and it is still on its way to who listens
    if (this.parsing !== null && this.res.writableFinished && this.isShared) {
      this.closeAtEnd(this.parsing);

      return;
    }

    // Bun drops what is left of a body with the answer: whoever waits for the end must learn of it
    if (this.isCutShort()) this.loseBody();
    else if (!this.res.writableFinished && (!this.isParsed || this.isDropped)) {
      this.destroy(new RequestAbortedError());
    } else if (this.isParsed || this.isStreamed) this.destroy();
    else this.dump();
  }

  private loseBody(): void {
    this.isLostWithAnswer = this.res.writableFinished;

    // Whoever has left it early wants none of it
    if (this.destroyed) return;

    if (this.res.writableFinished) this.tellLoss();

    this.destroy(new RequestAbortedError());
  }

  // Once, whether the answer or a part that does not come tells first
  private tellLoss(): void {
    if (this.isLossTold || this.isDetached || this.webRequest.signal.aborted) return;

    this.isLossTold = true;
    RequestStream.logger.warn(RequestStream.lostBody);
  }

  private isCutShort(): boolean {
    return (this.isStreamed || this.isAwaited()) && !this.readableEnded;
  }

  // The first part is asked for only a tick after somebody has begun to listen
  private isAwaited(): boolean {
    if (!this.expectsBody || this.isParsed || this.webRequest.bodyUsed) return false;

    return this.listenerCount('data') > 0 || this.listenerCount('readable') > 0;
  }

  // Whoever only waits for the end starts nothing
  private startIfIdle(): void {
    if (this.readableFlowing === null && this.listenerCount('readable') === 0) this.resume();
  }

  // A body that a parser has refused may have no end
  private closeAtEnd(parsing?: Promise<unknown>): void {
    const close = (): void => {
      this.destroy();
    };

    if (this.readableEnded) close();
    else this.once(RequestStream.endEvent, close);

    this.startIfIdle();

    // Later, as whoever reads it gets the error first
    parsing?.catch(() => setImmediate(close));
  }

  // As Node does with a body that nobody has read: it ends with the answer
  private dump(): void {
    this.closeAtEnd();
    this.push(null);
    this.resume();
  }

  private async readPart(): Promise<void> {
    this.bodyParts ??= this.openBody();

    if (this.bodyParts === null) {
      this.push(null);

      return;
    }

    const part = await this.waitForPart(this.bodyParts);

    // Outside of the wait: a listener that throws must not look like a client that left
    if (part !== undefined) {
      this.receivedSize += part.value?.length ?? 0;
      this.push(part.done === true ? null : BodyReader.viewAsBuffer(part.value));
    }
  }

  // Undefined once the body is lost, which ends the stream too
  private async waitForPart(
    parts: AsyncIterator<Uint8Array>,
  ): Promise<IteratorResult<Uint8Array> | undefined> {
    // It comes from the parser, which waits for the client itself
    if (this.parsing !== null) return this.waitForParser(parts);

    // A limit for each part: a large upload may take long, a silent client may not
    if (!this.isLimitedWhole) this.limitTime(this.adapterSettings.limits.body);

    this.awaitsPart = true;

    try {
      const part = await parts.next();

      if (!this.isLimitedWhole) this.limitTime(TimeLimits.none);

      this.res.refreshTimeout();

      return part;
    } catch {
      // Bun drops the rest of a body once its request is answered
      if (this.res.writableEnded) this.tellLoss();

      this.destroy(new RequestAbortedError());

      return undefined;
    } finally {
      this.awaitsPart = this.isLimitedWhole;
    }
  }

  private async waitForParser(
    parts: AsyncIterator<Uint8Array>,
  ): Promise<IteratorResult<Uint8Array> | undefined> {
    try {
      return await parts.next();
    } catch (error) {
      const isRefused = RequestBodyError.isOne(error);

      // As on Node the request ends for who only waits for that; a reader has to hear of the loss
      if (isRefused && !this.hasReader) return { done: true, value: undefined };

      this.isDropped = isRefused;

      this.destroy(new RequestAbortedError());

      return undefined;
    }
  }

  // Once the answer is out, its own limit holds: a client may need long for a large one
  private limitTime(seconds: number): void {
    if (!this.res.writableEnded) this.bunServer.timeout(this.webRequest, seconds);
  }

  // Null without a body, or when a parser has read it
  private openBody(): AsyncIterator<Uint8Array> | null {
    if (this.parsing !== null) return RequestStream.repeat(this.parsing);

    const { body, bodyUsed } = this.webRequest;

    return body === null || bodyUsed ? null : body[Symbol.asyncIterator]();
  }

  private static async *repeat(parsing: Promise<Uint8Array>): AsyncGenerator<Uint8Array> {
    const body = await parsing;

    if (body.length > 0) yield body;
  }
}
