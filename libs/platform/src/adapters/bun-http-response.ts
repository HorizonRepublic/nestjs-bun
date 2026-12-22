import { HttpStatus, Logger } from '@nestjs/common';

import { InvalidHeaderValueError } from '../errors/invalid-header-value.error.ts';
import { InvalidStatusCodeError } from '../errors/invalid-status-code.error.ts';
import { ResponseAlreadySentError } from '../errors/response-already-sent.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type {
  BinaryBody,
  EndCallback,
  HeaderList,
  HeaderValue,
  WriteCallback,
} from '../types/response.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import { ClientConnection } from './client-connection.ts';
import { ResponseBody } from './response-body.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { RedirectNote } from './utils/redirect-note.ts';
import { RedirectUrl } from './utils/redirect-url.ts';
import { Reply } from './utils/reply.ts';
import { WatchedEmitter } from './utils/watched-emitter.ts';

/**
 * The response handlers and exception filters get: the part of Express's API NodeAdapter has,
 * and a writable stream for Node's libraries.
 *
 * Why: it only collects the status and headers; the first reply builds the one `Response`.
 */
export class BunHttpResponse extends WatchedEmitter {
  private static readonly logger = new Logger(BunHttpResponse.name);
  private static readonly defaultEncodings: ReadonlySet<string> = new Set(['utf8', 'utf-8']);

  private static readonly events = {
    finish: 'finish',
    close: 'close',
    drain: 'drain',
    error: 'error',
  } as const;

  // What an application waits for on the request; pipe() begins with other events
  private static readonly lastEvents: ReadonlySet<unknown> = new Set(['close', 'aborted']);

  private static readonly headMethod = 'HEAD';

  private static readonly lowestStatus: number = HttpStatus.OK;
  private static readonly highestStatus = 599;

  // RFC 9110: these carry no body
  private static readonly bodilessStatuses: ReadonlySet<number> = new Set([
    HttpStatus.NO_CONTENT,
    HttpStatus.RESET_CONTENT,
    HttpStatus.NOT_MODIFIED,
  ]);

  // Bun lets most control characters through; Node refuses them
  private static readonly forbiddenInHeader = /[^\t\x20-\x7e\x80-\xff]/;

  private static readonly varyOnAccept = 'Accept';
  private static readonly varyOnAll = '*';
  private static readonly listSeparator = ',';

  /** Public because Nest and middleware assign it directly. */
  public statusCode: number = HttpStatus.OK;
  private headers: Headers | null = null;
  private result: Response | null = null;
  private parts: ResponseBody | null = null;
  private resolveResult: ((response: Response) => void) | null = null;
  private cachedLocals: Record<string, unknown> | undefined = undefined;
  private wasRefused = false;
  private isHeadWritten = false;
  private isWatched = false;
  private isFinished = false;
  private isClosed = false;

  /** While middleware runs, a refusal needs no error: nothing after it runs anyway. */
  public isInMiddleware = false;

  public constructor(public readonly req: BunHttpRequest) {
    super();
  }

  /** True after writeHead() too, as in Node: the headers can no longer change. */
  public get headersSent(): boolean {
    return this.result !== null || this.isHeadWritten;
  }

  /** Values that guards, interceptors and handlers share for one request. */
  public get locals(): Record<string, unknown> {
    if (this.cachedLocals === undefined) {
      const locals: Record<string, unknown> = Object.create(null);

      this.cachedLocals = locals;
    }

    return this.cachedLocals;
  }

  public set locals(value: Record<string, unknown>) {
    this.cachedLocals = value;
  }

  public status(statusCode: number): this {
    this.statusCode = statusCode;

    return this;
  }

  /** Sets one header, or every header of an object; a content type gets its charset. */
  public set(name: string, value: HeaderValue): this;
  public set(headers: Readonly<Record<string, HeaderValue>>): this;
  public set(
    nameOrHeaders: string | Readonly<Record<string, HeaderValue>>,
    value: HeaderValue = '',
  ): this {
    if (typeof nameOrHeaders === 'string') {
      const isContentType = nameOrHeaders.toLowerCase() === HttpHeader.contentType;

      return isContentType ? this.type(String(value)) : this.setHeader(nameOrHeaders, value);
    }

    for (const [name, item] of Object.entries(nameOrHeaders)) this.set(name, item);

    return this;
  }

  /** Same as `set()`. */
  public header(name: string, value: HeaderValue): this;
  public header(headers: Readonly<Record<string, HeaderValue>>): this;
  public header(
    nameOrHeaders: string | Readonly<Record<string, HeaderValue>>,
    value: HeaderValue = '',
  ): this {
    return typeof nameOrHeaders === 'string'
      ? this.set(nameOrHeaders, value)
      : this.set(nameOrHeaders);
  }

  /** Takes a media type or a file extension: "text/html", "html". */
  public type(type: string): this {
    return this.setHeader(HttpHeader.contentType, MediaType.resolve(type));
  }

  public append(name: string, value: HeaderValue): this {
    return this.appendHeader(name, value);
  }

  public get(name: string): string | string[] | undefined {
    return this.getHeader(name);
  }

  /** An array gives Set-Cookie one line per item; other headers join the items. */
  public setHeader(name: string, value: HeaderValue): this {
    const headers = this.openHeaders();

    if (typeof value === 'object') {
      headers.delete(name);

      return this.appendHeader(name, value);
    }

    headers.set(name, BunHttpResponse.readLine(name, value));

    return this;
  }

  public appendHeader(name: string, value: HeaderValue): this {
    const headers = this.openHeaders();

    for (const line of [value].flat()) {
      headers.append(name, BunHttpResponse.readLine(name, line));
    }

    return this;
  }

  /** Set-Cookie gives a list, as its lines cannot be joined into one. */
  public getHeader(name: string): string | string[] | undefined {
    const headers = this.readHeaders();

    if (headers === null) return undefined;

    if (name.toLowerCase() === HttpHeader.setCookie && headers.has(name)) {
      return headers.getSetCookie();
    }

    return headers.get(name) ?? undefined;
  }

  public getHeaderNames(): string[] {
    return [...(this.readHeaders()?.keys() ?? [])];
  }

  public hasHeader(name: string): boolean {
    return this.readHeaders()?.has(name) ?? false;
  }

  public removeHeader(name: string): void {
    this.openHeaders().delete(name);
  }

  /** Objects, numbers and booleans go out as JSON, bytes as binary, the rest as plain text. */
  public send(body?: unknown): this {
    if (body === undefined || body === null) {
      this.sendEmpty();
    } else if (Reply.isBinary(body)) {
      this.sendBody(body, MediaType.octetStream);
    } else if (Reply.isStream(body)) {
      throw new UnsupportedFeatureError('A stream or file in response.send()');
    } else if (typeof body === 'string') {
      this.sendBody(body, MediaType.plainText);
    } else if (typeof body === 'object' || typeof body === 'number' || typeof body === 'boolean') {
      this.json(body);
    } else {
      // oxlint-disable-next-line typescript/no-base-to-string -- no object gets here
      this.sendBody(String(body), MediaType.plainText);
    }

    return this;
  }

  public json(value?: unknown): this {
    const isPlain =
      typeof value === 'object' &&
      !this.isHeadWritten &&
      !this.isWrapped() &&
      !this.hasHeader(HttpHeader.contentType) &&
      !this.forbidsBody();

    if (isPlain) {
      this.finish(Response.json(value, this.buildInit()));
    } else {
      this.sendBody(JSON.stringify(value), MediaType.jsonUtf8);
    }

    return this;
  }

  /** Sends the name of the status as text: 404 gives "Not Found". */
  public sendStatus(statusCode: number): this {
    return this.status(statusCode)
      .setHeader(HttpHeader.contentType, MediaType.plainText)
      .send(Reply.nameStatus(statusCode));
  }

  /** Does nothing after a reply, so it is safe as a last resort. Takes the arguments of Node's. */
  public end(
    body?: string | BinaryBody | EndCallback | null,
    encoding?: string | EndCallback,
    callback?: EndCallback,
  ): this {
    // Not a search over the three: most calls have none, and the array would cost each of them
    if (typeof body === 'function') this.callOnFinish(body);
    else if (typeof encoding === 'function') this.callOnFinish(encoding);
    else if (typeof callback === 'function') this.callOnFinish(callback);

    if (this.writableEnded) return this;

    const last = typeof body === 'function' ? undefined : body;
    const lastEncoding = typeof encoding === 'function' ? undefined : encoding;

    if (this.parts === null) {
      this.sendLast(last, lastEncoding);
    } else {
      // Not this.write(): compression replaces it, and calls this end() when it is done
      if (last !== undefined && last !== null) this.writePart(this.parts, last, lastEncoding);

      this.parts.end();
    }

    return this;
  }

  private callOnFinish(callback: EndCallback): void {
    if (this.writableFinished) queueMicrotask(callback);
    else this.once(BunHttpResponse.events.finish, callback);
  }

  // Never leads back to send(), as libraries call end() from a replacement of it
  private sendLast(
    body: string | BinaryBody | null | undefined,
    encoding: string | undefined,
  ): void {
    if (body === undefined || body === null || this.forbidsBody()) {
      this.dropContentType();
      this.finishWith(null);

      return;
    }

    const isEncoded =
      typeof body === 'string' &&
      encoding !== undefined &&
      Buffer.isEncoding(encoding) &&
      !BunHttpResponse.defaultEncodings.has(encoding.toLowerCase());

    const isTyped = this.isHeadWritten || this.hasHeader(HttpHeader.contentType);

    // Without a type a browser guesses one, and may run the body as HTML
    if (!isTyped) this.setHeader(HttpHeader.contentType, Reply.nameType(body, isEncoded));

    this.finishWith(isEncoded ? Buffer.from(body, encoding) : body);
  }

  /** Sends a part of the body; false asks to wait for "drain", as the client reads slower. */
  public write(
    part: string | BinaryBody,
    encoding?: string | WriteCallback,
    callback?: WriteCallback,
  ): boolean {
    // The source goes on to its end instead of waiting for a "drain"
    if (this.wasRefused) return true;

    if (this.writableEnded) {
      this.refuseWrite(typeof encoding === 'function' ? encoding : callback);

      return false;
    }

    const parts = this.parts ?? this.openParts();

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
    const bytes = part instanceof ArrayBuffer ? new Uint8Array(part) : part;

    return parts.write(bytes, isKnown ? encoding : 'utf8', callback);
  }

  // Often from a callback, where an error nobody listens for would end the process
  private refuseWrite(callback: WriteCallback | undefined): void {
    const error = new ResponseAlreadySentError();

    if (this.listenerCount(BunHttpResponse.events.error) > 0) {
      this.emit(BunHttpResponse.events.error, error);
    } else {
      BunHttpResponse.logger.error(error);
    }

    callback?.(error);
  }

  /** Fixes the status and headers; they leave with the first part of the body. */
  public writeHead(
    statusCode: number,
    reasonOrHeaders?: string | HeaderList,
    headers?: HeaderList,
  ): this {
    if (this.wasRefused) return this;
    if (this.headersSent) throw new ResponseAlreadySentError();

    this.statusCode = statusCode;

    // Bun has no reason phrase of our choice
    this.writeHeaders(typeof reasonOrHeaders === 'string' ? headers : reasonOrHeaders);
    this.assertStatus();
    this.isHeadWritten = true;

    return this;
  }

  // An object, or a list of names and values, flat or in pairs
  private writeHeaders(headers: HeaderList | null | undefined): void {
    const lines = BunHttpResponse.listHeaders(headers ?? {});

    // A name may come twice; what was set before gives way
    for (let index = 0; index < lines.length; index += 2) this.removeHeader(String(lines[index]));

    for (let index = 0; index < lines.length; index += 2) {
      this.appendHeader(String(lines[index]), lines[index + 1] ?? '');
    }
  }

  // Names and values in turn; a value may be a list itself
  private static listHeaders(headers: HeaderList): readonly HeaderValue[] {
    if (!Array.isArray(headers)) return Object.entries(headers).flat();

    return Array.isArray(headers[0]) ? headers.flat() : headers;
  }

  /** Node's own names, which express-session relies on. */
  public get _header(): boolean {
    return this.headersSent;
  }

  public _implicitHeader(): void {
    this.writeHead(this.statusCode);
  }

  /** Sends the status and headers before there is a body. */
  public flushHeaders(): void {
    if (this.result === null) this.openParts();
  }

  /** Cuts the connection, so that nobody takes half an answer for a whole one. */
  public destroy(error?: Error): this {
    if (this.parts !== null) this.parts.destroy(error);
    else if (this.result === null) this.openParts().destroy(error);

    return this;
  }

  public cork(): void {
    this.parts?.cork();
  }

  public uncork(): void {
    this.parts?.uncork();
  }

  /** Only 0, "no limit": a handler has none anyway. */
  public setTimeout(milliseconds: number): this {
    return milliseconds === 0 ? this : this.refuse('response.setTimeout()');
  }

  /** The connection of the client, as on the request. */
  public get socket(): ClientConnection {
    return this.req.socket;
  }

  public get writable(): boolean {
    return !this.writableEnded && !this.destroyed;
  }

  public get writableEnded(): boolean {
    return this.parts === null ? this.result !== null : this.parts.writableEnded;
  }

  /** As in Node, for libraries that ask before they wait for the end. */
  public get finished(): boolean {
    return this.writableEnded;
  }

  public get writableFinished(): boolean {
    if (this.parts !== null) return this.parts.writableFinished;

    // Without a listener nobody waits for the event that would tell
    return this.result !== null && (this.isFinished || !this.isWatched);
  }

  public get writableNeedDrain(): boolean {
    return this.parts?.writableNeedDrain ?? false;
  }

  public get writableLength(): number {
    return this.parts?.writableLength ?? 0;
  }

  public get destroyed(): boolean {
    if (this.parts !== null) return this.parts.destroyed;

    return this.isClosed || (this.result === null && this.req.webRequest.signal.aborted);
  }

  protected override watch(): void {
    if (this.isWatched) return;

    this.isWatched = true;

    if (this.result === null) this.followClient();
    else if (this.parts === null) this.announceEnd();
  }

  private followClient(): void {
    const { signal } = this.req.webRequest;

    // Once the body is open, its stream tells
    const leave = (): void => {
      if (this.result === null) this.close();
    };

    if (signal.aborted) queueMicrotask(leave);
    else signal.addEventListener(ClientConnection.abortEvent, leave, { once: true });
  }

  // Bun does not tell when the bytes are out, so "finish" means the answer is complete
  private announceEnd(): void {
    queueMicrotask(() => {
      if (this.isClosed) return;

      this.isFinished = true;
      this.emit(BunHttpResponse.events.finish);
      this.close();
    });
  }

  private close(): void {
    if (this.isClosed) return;

    this.isClosed = true;
    this.emit(BunHttpResponse.events.close);
  }

  private openParts(): ResponseBody {
    this.writeImplicitHead();

    const isHead = this.req.originalMethod === BunHttpResponse.headMethod;

    const parts = new ResponseBody(!isHead && !this.forbidsBody(), () => {
      this.req.settle();
    });

    // First: a status that is not valid must not leave a stream nobody reads
    const response = new Response(parts.stream, this.buildInit());

    this.parts = parts;
    this.forwardEvents(parts);
    this.finish(response);

    // A source may be quiet for longer than an idle connection
    this.req.liftTimeout();

    return parts;
  }

  private forwardEvents(parts: ResponseBody): void {
    const { drain, finish, close, error } = BunHttpResponse.events;
    const { signal } = this.req.webRequest;

    parts.on(drain, () => this.emit(drain));
    parts.on(finish, () => this.emit(finish));

    parts.on(close, () => {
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

  /** Whether a library got a 500 for something unsupported, so nothing else may run. */
  public get isRefused(): boolean {
    return this.wasRefused;
  }

  /** Refuses with an error in a guard, so the route does not run: the client may repeat the request. */
  public refuseListener(feature: string, event: string | undefined): this {
    const isInRoute = !this.isInMiddleware && !this.headersSent;

    if (isInRoute && BunHttpResponse.lastEvents.has(event)) {
      throw new UnsupportedFeatureError(feature);
    }

    return this.refuse(feature);
  }

  /**
   * Answers 500 and logs what is missing; whatever the library does next has no effect.
   *
   * Why: it often runs in a callback, where an error would end the process.
   */
  public refuse(feature: string): this {
    if (this.result !== null) return this;

    BunHttpResponse.logger.error(new UnsupportedFeatureError(feature));

    // Such as "Cache-Control: max-age" of a file: nobody may keep the error
    this.headers = null;
    this.statusCode = HttpStatus.INTERNAL_SERVER_ERROR;

    // Not through end(): a library may have replaced it with one that gets here again
    this.finish(new Response(null, this.buildInit()));
    this.wasRefused = true;

    return this;
  }

  /** Redirects with a 302 unless a status comes first. */
  public redirect(url: string): void;
  public redirect(statusCode: number, url: string): void;
  public redirect(...target: [url: string] | [statusCode: number, url: string]): void {
    const [statusCode, url] = target.length === 1 ? [HttpStatus.FOUND, target[0]] : target;
    const location = RedirectUrl.encode(url);
    const note = RedirectNote.build(statusCode, location, this.req.headers[HttpHeader.accept]);

    this.status(statusCode).setHeader(HttpHeader.location, location);
    this.varyByAccept();

    if (note === null) {
      this.sendEmpty();
    } else {
      this.setHeader(HttpHeader.contentType, note.contentType).send(note.body);
    }
  }

  /** A bare 500 for failures outside Nest's exception layer; no error detail leaves the server. */
  public sendServerError(): void {
    this.statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    this.end();
  }

  /** Answers with a bare 500, or cuts an answer that has begun; also when a library broke the object. */
  public static abandon(response: BunHttpResponse): void {
    try {
      if (response.parts === null) response.sendServerError();
      else response.destroy();
    } catch {
      response.resolveResult?.(new Response(null, { status: HttpStatus.INTERNAL_SERVER_ERROR }));
    }
  }

  /** The response, once a handler sends it. */
  public takeResult(): Promise<Response> {
    return new Promise((resolve) => {
      this.resolveResult = resolve;

      if (this.result !== null) resolve(this.result);
    });
  }

  // After a reply, what was sent: Response.json() adds a content type of its own
  private readHeaders(): Headers | null {
    return this.result?.headers ?? this.headers;
  }

  private openHeaders(): Headers {
    // Written to and forgotten
    if (this.wasRefused) return new Headers();
    if (this.headersSent) throw new ResponseAlreadySentError();

    this.headers ??= new Headers();

    return this.headers;
  }

  private static readLine(name: string, value: string | number): string {
    const line = String(value);

    if (BunHttpResponse.forbiddenInHeader.test(line)) throw new InvalidHeaderValueError(name);

    return line;
  }

  // The note depends on Accept, so a cache must not serve it to everyone
  private varyByAccept(): void {
    const vary = this.headers?.get(HttpHeader.vary) ?? '';

    const lines = vary.toLowerCase().split(BunHttpResponse.listSeparator);
    const names = new Set(lines.map((name) => name.trim()));

    if (names.has(BunHttpResponse.varyOnAll) || names.has(HttpHeader.accept)) return;

    this.appendHeader(HttpHeader.vary, BunHttpResponse.varyOnAccept);
  }

  // Libraries such as compression replace these to change or delay the answer
  private isWrapped(): boolean {
    return (
      this.end !== BunHttpResponse.prototype.end ||
      this.writeHead !== BunHttpResponse.prototype.writeHead
    );
  }

  private sendEmpty(): void {
    this.dropContentType();

    if (this.isWrapped()) this.endWrapped();
    else this.finishWith(null);
  }

  private sendBody(body: string | BinaryBody, defaultType: string): void {
    if (this.forbidsBody()) {
      this.sendEmpty();

      return;
    }

    if (!this.isHeadWritten) this.setDefaultType(body, defaultType);

    if (this.isWrapped()) this.endWrapped(body);
    else this.finishWith(body);
  }

  private endWrapped(body?: string | BinaryBody): void {
    if (this.result !== null) throw new ResponseAlreadySentError();

    // Compression chooses by the size, and Bun adds it only at the end
    if (body !== undefined && !this.isHeadWritten) {
      this.setHeader(HttpHeader.contentLength, Buffer.byteLength(body));
    }

    this.end(body);
  }

  private dropContentType(): void {
    if (this.headers === null || this.isHeadWritten || !this.forbidsBody()) return;

    this.headers.delete(HttpHeader.contentType);
  }

  private finishWith(body: string | BinaryBody | null): void {
    this.writeImplicitHead();

    // A listener of the headers may have changed the status
    const isBodiless = body !== null && this.forbidsBody();

    this.finish(new Response(isBodiless ? null : body, this.buildInit()));
  }

  // Libraries add their headers in a writeHead() of their own
  private writeImplicitHead(): void {
    if (this.isHeadWritten || this.writeHead === BunHttpResponse.prototype.writeHead) return;

    this.writeHead(this.statusCode);
  }

  private setDefaultType(body: string | BinaryBody, defaultType: string): void {
    // Read first: asking a new, empty Headers is a needless native call
    const contentType = this.headers?.get(HttpHeader.contentType) ?? null;

    this.headers ??= new Headers();

    const { headers } = this;

    if (contentType === null) {
      headers.set(HttpHeader.contentType, defaultType);
    } else if (typeof body === 'string') {
      headers.set(HttpHeader.contentType, MediaType.addCharset(contentType));
    }
  }

  // Bun forgets a request it has answered, so we would not learn that the client left
  private answerAtEnd(parts: ResponseBody, response: Response): void {
    parts.once(BunHttpResponse.events.close, () => {
      const { INTERNAL_SERVER_ERROR: status } = HttpStatus;

      // Bun cuts no connection without a body
      this.resolveResult?.(parts.writableFinished ? response : new Response(null, { status }));
    });
  }

  private forbidsBody(): boolean {
    return BunHttpResponse.bodilessStatuses.has(this.statusCode);
  }

  private buildInit(): ResponseInit {
    this.assertStatus();

    const { headers, statusCode: status } = this;

    return headers === null ? { status } : { status, headers };
  }

  // Bun would send an undefined status as a 200
  private assertStatus(): void {
    const { lowestStatus, highestStatus } = BunHttpResponse;

    if (!(this.statusCode >= lowestStatus && this.statusCode <= highestStatus)) {
      throw new InvalidStatusCodeError(this.statusCode, lowestStatus, highestStatus);
    }
  }

  private finish(response: Response): void {
    if (this.wasRefused) return;
    if (this.result !== null) throw new ResponseAlreadySentError();

    this.result = response;

    // First: a broken request must not keep the answer
    if (this.parts?.stream === null) this.answerAtEnd(this.parts, response);
    else this.resolveResult?.(response);

    try {
      this.req.settle();
    } catch {
      // Express replaced its prototype; the answer is out
    }

    if (this.isWatched && this.parts === null) this.announceEnd();
  }
}
