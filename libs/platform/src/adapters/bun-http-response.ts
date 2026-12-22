import { HttpStatus, Logger } from '@nestjs/common';

import { InvalidHeaderValueError } from '../errors/invalid-header-value.error.ts';
import { InvalidStatusCodeError } from '../errors/invalid-status-code.error.ts';
import { ResponseAlreadySentError } from '../errors/response-already-sent.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { BinaryBody, EndCallback, HeaderValue } from '../types/response.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { RedirectNote } from './utils/redirect-note.ts';
import { RedirectUrl } from './utils/redirect-url.ts';
import { Reply } from './utils/reply.ts';

/**
 * The response handlers and exception filters get: the part of Express's API NodeAdapter has.
 *
 * Why: it only collects the status and headers; the first reply builds the one `Response`.
 */
export class BunHttpResponse {
  private static readonly logger = new Logger(BunHttpResponse.name);
  private static readonly defaultEncodings: ReadonlySet<string> = new Set(['utf8', 'utf-8']);
  private static readonly encodedText = 'text/plain';

  // What a guard or a handler waits for before it goes on; pipe() begins with other events
  private static readonly lastEvents: ReadonlySet<unknown> = new Set([
    'finish',
    'close',
    'aborted',
  ]);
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
  private resolveResult: ((response: Response) => void) | null = null;
  private cachedLocals: Record<string, unknown> | undefined = undefined;
  private wasRefused = false;

  /** While middleware runs, a refusal needs no error: nothing after it runs anyway. */
  public isInMiddleware = false;

  public constructor(public readonly req: BunHttpRequest) {}

  public get headersSent(): boolean {
    return this.result !== null;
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
      typeof value === 'object' && !this.hasHeader(HttpHeader.contentType) && !this.forbidsBody();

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
    body?: string | BinaryBody | EndCallback,
    encoding?: string | EndCallback,
    callback?: EndCallback,
  ): this {
    if (!this.headersSent) this.sendLast(typeof body === 'function' ? undefined : body, encoding);

    // Not a search over the three: most calls have none, and the array would cost each of them
    if (typeof body === 'function') queueMicrotask(body);
    else if (typeof encoding === 'function') queueMicrotask(encoding);
    else if (typeof callback === 'function') queueMicrotask(callback);

    return this;
  }

  private sendLast(
    body: string | BinaryBody | undefined,
    encoding: string | EndCallback | undefined,
  ): void {
    const isEncoded =
      typeof encoding === 'string' &&
      Buffer.isEncoding(encoding) &&
      !BunHttpResponse.defaultEncodings.has(encoding.toLowerCase());

    // No charset for a type that is not set: the bytes are not UTF-8
    if (typeof body === 'string' && isEncoded) {
      this.sendBody(Buffer.from(body, encoding), BunHttpResponse.encodedText);
    } else {
      this.send(body);
    }
  }

  /** Whether a library got a 500 for something unsupported, so nothing else may run. */
  public get isRefused(): boolean {
    return this.wasRefused;
  }

  /** As in Node, for libraries that ask before they wait for the end. */
  public get finished(): boolean {
    return this.headersSent;
  }

  /** Not supported yet, like every method of a stream below; the request gets a 500. */
  public on(event?: string): this {
    return this.refuseListener('response.on()', event);
  }

  public once(event?: string): this {
    return this.refuseListener('response.once()', event);
  }

  public addListener(): this {
    return this.refuse('response.addListener()');
  }

  public prependListener(): this {
    return this.refuse('response.prependListener()');
  }

  public write(): boolean {
    this.refuse('response.write()');

    // The source goes on to its end instead of waiting for a "drain"
    return true;
  }

  public writeHead(): this {
    return this.refuse('response.writeHead()');
  }

  public flushHeaders(): void {
    this.refuse('response.flushHeaders()');
  }

  public setTimeout(): this {
    return this.refuse('response.setTimeout()');
  }

  public destroy(): this {
    return this.refuse('response.destroy()');
  }

  /** Nothing listens, so there is nothing to do. */
  public removeListener(): this {
    return this;
  }

  public off(): this {
    return this;
  }

  public removeAllListeners(): this {
    return this;
  }

  public listenerCount(): number {
    return 0;
  }

  public emit(): boolean {
    return false;
  }

  public cork(): void {
    // Nothing is written in parts
  }

  public uncork(): void {
    // Nothing is written in parts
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
    if (this.headersSent) return this;

    BunHttpResponse.logger.error(new UnsupportedFeatureError(feature));

    // Such as "Cache-Control: max-age" of a file: nobody may keep the error
    this.headers = null;
    this.statusCode = HttpStatus.INTERNAL_SERVER_ERROR;

    // Not through end(): a library may have replaced it with one that gets here again
    this.sendEmpty();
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

  /** Answers with a bare 500 even when a library broke the response object. */
  public static abandon(response: BunHttpResponse): void {
    try {
      response.sendServerError();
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
    if (this.result !== null) throw new ResponseAlreadySentError();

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

  private sendEmpty(): void {
    if (this.forbidsBody()) this.headers?.delete(HttpHeader.contentType);

    this.finish(new Response(null, this.buildInit()));
  }

  private sendBody(body: string | BinaryBody, defaultType: string): void {
    if (this.forbidsBody()) {
      this.sendEmpty();

      return;
    }

    // Read first: asking a new, empty Headers is a needless native call
    const contentType = this.headers?.get(HttpHeader.contentType) ?? null;
    const headers = this.openHeaders();

    if (contentType === null) {
      headers.set(HttpHeader.contentType, defaultType);
    } else if (typeof body === 'string') {
      headers.set(HttpHeader.contentType, MediaType.addCharset(contentType));
    }

    this.finish(new Response(body, this.buildInit()));
  }

  private forbidsBody(): boolean {
    return BunHttpResponse.bodilessStatuses.has(this.statusCode);
  }

  // Bun would send an undefined status as a 200
  private buildInit(): ResponseInit {
    const { headers, statusCode: status } = this;
    const { lowestStatus, highestStatus } = BunHttpResponse;

    if (!(status >= lowestStatus && status <= highestStatus)) {
      throw new InvalidStatusCodeError(status, lowestStatus, highestStatus);
    }

    return headers === null ? { status } : { status, headers };
  }

  private finish(response: Response): void {
    if (this.wasRefused) return;
    if (this.result !== null) throw new ResponseAlreadySentError();

    this.result = response;

    // First: a broken request must not keep the answer
    this.resolveResult?.(response);

    try {
      this.req.settle();
    } catch {
      // Express replaced its prototype; the answer is out
    }
  }
}
