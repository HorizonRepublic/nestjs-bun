import { HttpStatus, Logger } from '@nestjs/common';

import { ResponseAlreadySentError } from '../errors/response-already-sent.error.ts';
import type { BinaryBody, EndCallback, WriteCallback } from '../types/response.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import { ClientConnection } from './client-connection.ts';
import { ResponseBody } from './response-body.ts';
import { HttpHeader } from './utils/http-header.ts';
import { HttpMethod } from './utils/http-method.ts';
import { Reply } from './utils/reply.ts';
import { TimeLimits } from './utils/time-limits.ts';
import { Time } from './utils/time.ts';
import { WatchedEmitter } from './utils/watched-emitter.ts';

/**
 * The answer as Node's writable stream: its parts, events and state.
 *
 * Why: most answers are whole, so the stream itself opens at the first write().
 */
export abstract class ResponseStream extends WatchedEmitter {
  private static readonly logger = new Logger(ResponseStream.name);

  private static readonly events = {
    finish: 'finish',
    close: 'close',
    drain: 'drain',
    error: 'error',
    timeout: 'timeout',
  } as const;

  // What an end gets to leave when the answer is destroyed
  private static readonly lastPartMs = 10;

  private static readonly silentMs: number = Time.toMs({ seconds: 5 });
  private static readonly looks = 5;

  // Stands for an answer whose first parts are still held
  private static readonly unsent = new Response(null);

  private static readonly smallPiece = 2 ** 16;

  // Without a time limit, which may still come: smaller ones cost a tenth more
  private static readonly largePiece = 2 ** 20;

  protected sentResponse: Response | null = null;
  protected resolveResult: ((response: Response) => void) | null = null;
  private bodyParts: ResponseBody | null = null;
  private limitTimer: NodeJS.Timeout | null = null;
  private isExpected = false;
  private moveCount = 0;
  private isWatched = false;
  private isFollowed = false;
  private isFinished = false;
  private isClosed = false;
  private isTimed = false;

  /**
   * Set by the server, which knows nothing of this answer.
   *
   * @internal
   */
  public hasCommonLimit = false;

  private isLimitSpent = false;
  private hasFile = false;

  /**
   * What the server does after that time without a part; tells whether anybody has heard it.
   *
   * @internal
   */
  public onSilence: (() => boolean) | null = null;

  /**
   * Ended and then destroyed, with a moment to go out: not lost yet.
   *
   * @internal
   */
  public isLeaving = false;

  /**
   * That of a handshake or a poll: its client stays when it is out.
   *
   * @internal
   */
  public isForGateway = false;

  // Destroyed before anything was sent: as in Node, what comes later is no error, and lost
  protected isCut = false;

  /** @internal */
  public constructor(public readonly req: BunHttpRequest) {
    super();
  }

  protected get isStreaming(): boolean {
    return this.bodyParts !== null;
  }

  /** The status and headers, which can no longer change. */
  protected abstract prepareHead(): ResponseInit;

  /** Whether a file is ready, and waits only for the end: nothing may come before it. */
  protected abstract get hasHeldFile(): boolean;

  /**
   * Whether the status is one that carries no body.
   *
   * @internal
   */
  public abstract forbidsBody(): boolean;

  /** Sends a part of the body; false asks to wait for "drain", as the client reads slower. */
  public write(
    part: string | BinaryBody,
    encoding?: string | WriteCallback,
    callback?: WriteCallback,
  ): boolean {
    if (this.writableEnded) {
      this.refuseWrite(typeof encoding === 'function' ? encoding : callback);

      return false;
    }

    // Before the headers leave, or the filters could not answer
    Reply.assertChunk(part);

    // Its length has been told, so there is no room for more
    if (this.hasHeldFile) {
      const done = typeof encoding === 'function' ? encoding : callback;

      if (done !== undefined) queueMicrotask(done);

      return true;
    }

    const parts = this.bodyParts ?? this.openParts();

    return typeof encoding === 'function'
      ? this.writePart(parts, part, undefined, encoding)
      : this.writePart(parts, part, encoding, callback);
  }

  private writePart(
    parts: ResponseBody,
    part: string | BinaryBody,
    encoding: string | undefined,
    callback?: WriteCallback,
  ): boolean {
    const isKnown = encoding !== undefined && Buffer.isEncoding(encoding);
    const bytes = Reply.isBinary(part) ? Reply.viewBytes(part) : part;
    const scope = parts.keepScope();

    // Cheaper than AsyncResource.bind()
    const done =
      typeof callback === 'function'
        ? (...given: Parameters<WriteCallback>): void => {
            scope(callback, ...given);
          }
        : undefined;

    this.refreshTimeout();

    const pieceSize =
      this.limitTimer === null ? ResponseStream.largePiece : ResponseStream.smallPiece;

    if (bytes.length > pieceSize) {
      const whole =
        typeof bytes === 'string' ? Buffer.from(bytes, isKnown ? encoding : 'utf8') : bytes;

      return this.writePieces(parts, whole, pieceSize, done);
    }

    return parts.write(bytes, isKnown ? encoding : 'utf8', done);
  }

  // Each piece the client has taken counts for its time limit: whoever reads must not be cut
  private writePieces(
    parts: ResponseBody,
    bytes: Uint8Array,
    pieceSize: number,
    callback?: WriteCallback,
  ): boolean {
    const lastStart = Math.floor((bytes.byteLength - 1) / pieceSize) * pieceSize;

    for (let start = 0; start < lastStart; start += pieceSize) {
      parts.write(bytes.subarray(start, start + pieceSize), () => {
        this.refreshTimeout();
      });
    }

    return parts.write(bytes.subarray(lastStart), callback);
  }

  // Often from a callback, where an error nobody listens for would end the process
  private refuseWrite(callback: WriteCallback | undefined): void {
    const error = new ResponseAlreadySentError(true);

    if (this.listenerCount(ResponseStream.events.error) > 0) {
      this.emit(ResponseStream.events.error, error);
    } else {
      ResponseStream.logger.error(error);
    }

    callback?.(error);
  }

  /** The rest of end() once the answer goes out in parts. */
  protected endParts(last: string | BinaryBody | null, encoding: string | undefined): void {
    if (this.bodyParts === null) return;

    // Whoever ends it because the client has left must not make it look complete
    if (this.req.webRequest.signal.aborted) {
      this.bodyParts.destroy();

      return;
    }

    // Not this.write(): compression replaces it, and calls this end() when it is done
    if (last !== null) this.writePart(this.bodyParts, last, encoding);

    this.bodyParts.keepScope();
    this.bodyParts.end();

    // Now, not once the last part is taken: a client that reads no more would never be cut. After
    // end(), which may still open the stream
    this.req.settle(this.bodyParts.isLarge);
  }

  protected callOnFinish(callback: EndCallback): void {
    if (this.writableFinished) queueMicrotask(callback);
    else this.once(ResponseStream.events.finish, callback);
  }

  /** Sends the status and headers before there is a body; for HEAD, with the end of the answer. */
  public flushHeaders(): void {
    if (this.sentResponse === null) this.openParts().open();
  }

  /**
   * Cuts the connection, so that nobody takes half an answer for a whole one. One that was ended
   * gets a moment to leave first: on Node it is with the system by then.
   */
  public destroy(error?: Error): this {
    const isGoingOut = this.bodyParts?.writableEnded === true && !this.bodyParts.destroyed;

    if (!isGoingOut || this.req.webRequest.signal.aborted) {
      this.cutOff(error);

      return this;
    }

    this.isLeaving = true;

    setTimeout(() => {
      this.isLeaving = false;
      if (!this.writableFinished) this.cutOff(error);
    }, ResponseStream.lastPartMs);

    return this;
  }

  /**
   * Also for an answer that was ended, whose client does not take it.
   *
   * @internal
   */
  public cutOff(error?: Error): void {
    this.isLeaving = false;

    this.req.socket.runOutside(() => {
      if (this.bodyParts !== null) this.bodyParts.destroy(error);
      else if (this.sentResponse === null) this.cut(error);
    });
  }

  private cut(error: Error | undefined): void {
    const parts = this.openWith({}, !this.isHead());

    this.isCut = true;
    parts.destroy(error);
  }

  public cork(): void {
    this.bodyParts?.cork();
  }

  public uncork(): void {
    this.bodyParts?.uncork();
  }

  /**
   * Emits "timeout" after that long without a new part; cuts the answer when nobody listens. Call it
   * before a large part: of one that is on its way Bun only tells every megabyte or two.
   */
  public setTimeout(milliseconds: number, callback?: () => void): this {
    const { timeout, close } = ResponseStream.events;

    if (callback !== undefined) this.on(timeout, callback);

    this.hasCommonLimit = false;

    if (!this.isTimed) {
      this.isTimed = true;

      this.once(close, () => {
        clearTimeout(this.limitTimer ?? undefined);
      });
    }

    clearTimeout(this.limitTimer ?? undefined);
    this.limitTimer = null;

    // 0 is a choice, no number or one below is none
    this.isLimitSpent = !(milliseconds >= 0);

    if (milliseconds > 0 && !this.isClosed && !this.hasFile) {
      this.limitTimer = setTimeout(
        () => {
          ResponseStream.expire(this);
        },
        Math.min(milliseconds, TimeLimits.longestTimer),
      ).unref();

      this.followTakes();
    }

    return this;
  }

  // Whoever writes all at once writes no more, while the client goes on to read
  private followTakes(): void {
    if (this.bodyParts === null) return;

    this.bodyParts.onTake = (): void => {
      // Express replaces the prototype of the response
      ResponseStream.prototype.refreshTimeout.call(this);
    };
  }

  // Not methods: Express replaces the prototype of the response, and that of the request
  private static expire(response: ResponseStream): void {
    const { writableEnded: wasEnded } = response;

    response.isLimitSpent = true;

    let isHeard = response.emit(ResponseStream.events.timeout, response.socket);

    try {
      isHeard = ResponseStream.tellServer(response) || isHeard;
    } finally {
      // What the callback has sent goes out whole
      if (!isHeard && (wasEnded || !response.writableEnded)) ResponseStream.cutSilent(response);
    }
  }

  private static tellServer({ socket, onSilence }: ResponseStream): boolean {
    if (socket instanceof ClientConnection) socket.announceTimeout();

    return onSilence?.() ?? false;
  }

  private static cutSilent(response: ResponseStream): void {
    // With the prototype of Express there is only the other
    if (Object.prototype.isPrototypeOf.call(ResponseStream.prototype, response)) {
      response.cutOff();
    } else response.destroy();
  }

  /**
   * Whoever has begun the answer has passed the request on, and nobody has taken it. Node cuts it at
   * once; here it may still be ended, as long as parts come or are taken.
   *
   * @internal
   */
  public expectEnd(): void {
    if (this.writableEnded || this.isClosed || this.isExpected) return;

    this.isExpected = true;

    let moves = this.moveCount;
    let waiting = this.writableLength;
    let since = performance.now();

    const timer = setInterval(() => {
      const hasMoved = moves !== this.moveCount || waiting !== this.writableLength;

      // An application with a limit of its own, or with none by 0, has chosen how long it may take
      const isChosen = this.isTimed && !this.hasCommonLimit && !this.isLimitSpent;

      if (hasMoved || isChosen) {
        moves = this.moveCount;
        waiting = this.writableLength;
        since = performance.now();
      } else if (performance.now() - since >= ResponseStream.readPatience(waiting)) {
        clearInterval(timer);
        if (!this.writableEnded) this.cutOff();
      }
    }, ResponseStream.silentMs / ResponseStream.looks).unref();

    this.once(ResponseStream.events.close, () => {
      clearInterval(timer);
    });
  }

  // What waits is up to the client, of which Linux tells only every megabyte or two
  private static readPatience(waiting: number): number {
    return waiting > 0 ? TimeLimits.longestTakeMs : ResponseStream.silentMs;
  }

  /**
   * Counts setTimeout() from now: parts of the request keep a connection alive too.
   *
   * @internal
   */
  public refreshTimeout(): void {
    this.moveCount++;
    if (this.limitTimer === null) return;

    this.isLimitSpent = false;
    this.limitTimer.refresh();
  }

  /**
   * Whom to tell of each part of the request, when there is a time limit.
   *
   * @internal
   */
  public get partListener(): (() => void) | undefined {
    if (!this.isLimited) return undefined;

    return () => {
      this.refreshTimeout();
    };
  }

  /**
   * Whether parts have to be told of, as they come or go.
   *
   * @internal
   */
  public get isLimited(): boolean {
    return this.limitTimer !== null;
  }

  /** The connection of the client, as on the request. */
  public get socket(): ClientConnection {
    return this.req.socket;
  }

  /** Node's older name for the socket. */
  public get connection(): ClientConnection {
    return this.socket;
  }

  public set connection(value: unknown) {
    Object.defineProperty(this, 'connection', { value, writable: true, configurable: true });
  }

  /** Also true once the client has left, as in Node: `finished()` would else take it for a success. */
  public get writable(): boolean {
    return !this.writableEnded;
  }

  public get writableEnded(): boolean {
    return this.bodyParts === null ? this.sentResponse !== null : this.bodyParts.writableEnded;
  }

  /** As in Node, for libraries that ask before they wait for the end. */
  public get finished(): boolean {
    return this.writableEnded;
  }

  public get writableFinished(): boolean {
    if (this.bodyParts !== null) return this.bodyParts.writableFinished;

    // Without a listener nobody waits for the event that would tell
    return this.sentResponse !== null && (this.isFinished || !this.isWatched);
  }

  public get writableNeedDrain(): boolean {
    return this.bodyParts?.writableNeedDrain ?? false;
  }

  public get writableLength(): number {
    return this.bodyParts?.writableLength ?? 0;
  }

  /** By it `stream.finished()` knows that "close" does not come any more. */
  public get closed(): boolean {
    return this.isClosed;
  }

  public get destroyed(): boolean {
    if (this.bodyParts !== null) return this.isLeaving || this.bodyParts.destroyed;

    return this.isClosed || (this.sentResponse === null && this.req.webRequest.signal.aborted);
  }

  protected override watch(event: string | symbol): void {
    // For "finish" alone it is enough to ask with the answer whether the client has left
    if (event !== ResponseStream.events.finish) this.followClient();
    if (this.isWatched) return;

    this.isWatched = true;

    if (this.sentResponse === null) this.req.rememberClient();
    else if (this.bodyParts === null) this.announceEnd();
  }

  private followClient(): void {
    if (this.isFollowed || this.sentResponse !== null) return;

    this.isFollowed = true;

    const { signal } = this.req.webRequest;

    // Once the body is open, its stream tells
    const leave = (): void => {
      if (this.sentResponse === null) this.close();
    };

    if (signal.aborted) queueMicrotask(leave);
    else signal.addEventListener(ClientConnection.abortEvent, leave, { once: true });
  }

  private announceAnswer(): void {
    // Also with a listener that follows the client: it may have come after the client left
    if (this.req.webRequest.signal.aborted) this.close();

    this.announceEnd();
  }

  // Bun does not tell when the bytes are out, so "finish" means the answer is complete
  private announceEnd(): void {
    const announce = (isSent: boolean): void => {
      if (this.isClosed) return;

      this.isFinished = isSent;

      // Also when a listener throws: others release by "close" what they hold
      try {
        if (isSent) this.emit(ResponseStream.events.finish);
      } finally {
        this.close();
      }
    };

    // Later for a file: a listener may delete it, and Bun opens it only now
    if (this.hasFile) this.req.callOnceSent(announce);
    else {
      queueMicrotask(() => {
        announce(true);
      });
    }
  }

  private close(): void {
    if (this.isClosed) return;

    this.isClosed = true;
    this.emit(ResponseStream.events.close);
  }

  private openParts(): ResponseBody {
    // First: a status that is not valid must not leave a stream nobody reads
    const head = this.prepareHead();

    return this.openWith(head, !this.isHead() && !this.forbidsBody());
  }

  /**
   * Whether the client wants no body, whatever is written.
   *
   * @internal
   */
  public isHead(): boolean {
    return this.req.originalMethod === HttpMethod.head;
  }

  private openWith(head: ResponseInit, hasBody: boolean): ResponseBody {
    const parts = new ResponseBody(
      hasBody
        ? (body): void => {
            ResponseStream.sendParts(this, body, head);
          }
        : null,
    );

    this.bodyParts = parts;
    if (this.limitTimer !== null) this.followTakes();
    this.answerWith(hasBody ? ResponseStream.unsent : new Response(null, head));

    // After the answer, which it sends when the client has already left
    this.forwardEvents(parts);

    // The end of the request may take long
    if (!hasBody) this.req.liftTimeout();

    return parts;
  }

  // Not a method: Express replaces the prototype of the response
  private static sendParts(
    response: ResponseStream,
    body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>,
    head: ResponseInit,
  ): void {
    const answer = ResponseStream.buildAnswer(body, head);

    response.sentResponse = answer;
    if (response.req.isLast) ResponseStream.askToLeave(answer);

    response.resolveResult?.(answer);

    // A source may be quiet for longer than an idle connection
    if (body instanceof ReadableStream) response.req.liftTimeout();
  }

  // Bun calls bytes without a type a file to download, but not a stream, whose length it still tells
  private static buildAnswer(
    body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>,
    head: ResponseInit,
  ): Response {
    const answer = new Response(body, head);

    if (body instanceof ReadableStream || answer.headers.has(HttpHeader.contentType)) return answer;

    const stream = new ReadableStream<Uint8Array>({
      start: (controller): void => {
        controller.enqueue(body);
        controller.close();
      },
    });

    return new Response(stream, head);
  }

  // Without a body nothing was cut, and the connection goes on
  private endConnection({ isSent }: ResponseBody): void {
    if (isSent) this.req.endSoon();
    else this.req.settle();
  }

  private forwardEvents(parts: ResponseBody): void {
    const { drain, finish, close, error } = ResponseStream.events;
    const { signal } = this.req.webRequest;

    parts.on(drain, () => this.emit(drain));

    parts.on(finish, () => {
      if (parts.isLarge) this.req.noteLargeAnswer();

      // The error would keep the parts from closing, and others wait for "close"
      try {
        this.emit(finish);
      } catch (failure) {
        parts.destroy();

        throw failure;
      }
    });

    parts.on(close, () => {
      // Bun cuts no client that has stopped reading, so a time limit has to
      if (!parts.writableFinished) this.endConnection(parts);

      this.close();
    });

    // As in Node, only whoever called destroy() knows the error
    parts.on(error, () => undefined);

    const leave = (): void => {
      parts.destroy();
    };

    if (signal.aborted) leave();
    else signal.addEventListener(ClientConnection.abortEvent, leave, { once: true });
  }

  /**
   * The response, once a handler sends it.
   *
   * @internal
   */
  public takeResult(): Promise<Response> {
    return new Promise((resolve) => {
      this.resolveResult = resolve;

      const { sentResponse } = this;

      if (sentResponse !== null && sentResponse !== ResponseStream.unsent) resolve(sentResponse);
    });
  }

  /** Sends the one answer; a second is an error. */
  protected answerWith(response: Response, isLarge = false, hasFile = false): void {
    if (this.isCut) return;
    if (this.sentResponse !== null) throw new ResponseAlreadySentError();

    this.beginFile(hasFile);

    this.sentResponse = response;
    if (this.req.isLast && response !== ResponseStream.unsent) ResponseStream.askToLeave(response);

    // First: a broken request must not keep the answer
    this.passOn(response);

    this.settleRequest(isLarge);

    if (this.isWatched && this.bodyParts === null) this.announceAnswer();
  }

  private passOn(response: Response): void {
    if (response === ResponseStream.unsent) return;

    if (this.bodyParts === null) this.resolveResult?.(response);
    else this.answerAtEnd(this.bodyParts, response);
  }

  // Or a client sends its next request on a connection that closes at that moment
  private static askToLeave({ headers }: Response): void {
    if (!headers.has(HttpHeader.connection)) headers.set(HttpHeader.connection, 'close');
  }

  private settleRequest(isLarge: boolean): void {
    try {
      this.req.settle(isLarge);
    } catch {
      // Express replaced its prototype; the answer is out
    }
  }

  // Nobody counts the parts of a file, so a large one would seem to stand still
  private beginFile(hasFile: boolean): void {
    this.hasFile = hasFile;

    if (hasFile) clearTimeout(this.limitTimer ?? undefined);
  }

  // Bun forgets a request it has answered, so we would not learn that the client left
  private answerAtEnd(parts: ResponseBody, response: Response): void {
    parts.once(ResponseStream.events.close, () => {
      const { INTERNAL_SERVER_ERROR: status } = HttpStatus;

      // Bun cuts no connection without a body
      this.resolveResult?.(parts.writableFinished ? response : new Response(null, { status }));
    });
  }
}
