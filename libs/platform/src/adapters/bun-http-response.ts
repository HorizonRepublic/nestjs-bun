import { HttpStatus } from '@nestjs/common';
import type { StreamableFile } from '@nestjs/common';

import { InvalidCookieError } from '../errors/invalid-cookie.error.ts';
import { InvalidHeaderValueError } from '../errors/invalid-header-value.error.ts';
import { InvalidStatusCodeError } from '../errors/invalid-status-code.error.ts';
import { ResponseAlreadySentError } from '../errors/response-already-sent.error.ts';
import { SendFileError } from '../errors/send-file.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { BunCookieOptions } from '../types/cookie.ts';
import type {
  BinaryBody,
  EndCallback,
  FileErrorResponse,
  HeaderList,
  HeaderValue,
} from '../types/response.ts';
import type { BunSendFileCallback, BunSendFileOptions } from '../types/send-file.ts';
import { FileReply } from './file-reply.ts';
import { ResponseStream } from './response-stream.ts';
import { SentFile } from './sent-file.ts';
import { FileOptions } from './utils/file-options.ts';
import { FilePath } from './utils/file-path.ts';
import { HeaderLine } from './utils/header-line.ts';
import { HeaderSet } from './utils/header-set.ts';
import { HttpErrors } from './utils/http-errors.ts';
import { HttpHeader } from './utils/http-header.ts';
import { JsonDates } from './utils/json-dates.ts';
import { MediaType } from './utils/media-type.ts';
import { NodeHeaders } from './utils/node-headers.ts';
import { RedirectNote } from './utils/redirect-note.ts';
import { RedirectUrl } from './utils/redirect-url.ts';
import { Reply } from './utils/reply.ts';
import { SetCookie } from './utils/set-cookie.ts';
import { TimeLimits } from './utils/time-limits.ts';
import { VaryHeader } from './utils/vary-header.ts';

/**
 * The response handlers and exception filters get: the part of Express's API NodeAdapter has,
 * and a writable stream for Node's libraries.
 *
 * Why: it only collects the status and headers; the first reply builds the one `Response`.
 *
 * @publicApi
 */
export class BunHttpResponse extends ResponseStream {
  private static readonly defaultEncodings: ReadonlySet<string> = new Set(['utf8', 'utf-8']);

  private static readonly lowestStatus: number = HttpStatus.OK;
  private static readonly highestStatus = 599;

  // RFC 9110: these carry no body
  private static readonly bodilessStatuses: ReadonlySet<number> = new Set([
    HttpStatus.NO_CONTENT,
    HttpStatus.RESET_CONTENT,
    HttpStatus.NOT_MODIFIED,
  ]);

  private static readonly unnamedFile = 'inline';

  private static readonly varyOnAccept = 'Accept';

  static {
    NodeHeaders.adopt(BunHttpResponse.prototype);
  }

  /**
   * Asked by setHeader() of a message of node:http, which libraries take for ours.
   *
   * @internal
   */
  public _isLenientHeaderValidation(): boolean {
    return false;
  }

  /** Public because Nest and middleware assign it directly. */
  public statusCode: number = HttpStatus.OK;

  // Those of this answer alone, once it needs them
  private ownHeaders: Headers | null = null;
  private commonHeaders: HeaderSet = HeaderSet.empty;
  private cachedLocals: Record<string, unknown> | undefined = undefined;

  // Of the head, once written; and of an answer that is over, while a library still sends it
  private headStatus: number | null = null;
  private endedStatus: number | null = null;
  private ownMessage: string | undefined = undefined;

  // A replaced end() was called for it, and may ignore the call for the answer of the error
  private hasHeadFailed = false;
  private failedEncoding: HeaderValue | undefined = undefined;

  // Of an answer that has a type without a header of its own
  private sentHead: Response | null = null;
  private hasJsonPassedSend = false;

  // It goes out once middleware that replaced end() calls the one it has replaced
  private heldFile: Blob | null = null;

  /** True after writeHead() too, as in Node: the headers can no longer change. */
  public get headersSent(): boolean {
    return (this.sentResponse !== null && !this.isCut) || this.headStatus !== null;
  }

  /** The standard text of the status once the answer is out, for access logs: Bun sends no other. */
  public get statusMessage(): string | undefined {
    return this.ownMessage ?? (this.headersSent ? Reply.nameStatus(this.finalStatus) : undefined);
  }

  public set statusMessage(message: string | undefined) {
    this.ownMessage = message;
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
    // One that is empty is none, as in Express
    if (this.getHeader(name) === '') this.removeHeader(name);

    return this.appendHeader(name, value);
  }

  /** Sets a cookie as Express does; an object goes as "j:" and its JSON. */
  public cookie(name: string, value: unknown, given?: BunCookieOptions | null): this {
    const options = given ?? {};
    // oxlint-disable-next-line typescript/no-base-to-string -- no object gets there
    const text = typeof value === 'object' ? `j:${JSON.stringify(value)}` : String(value);

    return this.append(
      HttpHeader.setCookie,
      SetCookie.serialize(name, options.signed ? this.signCookie(text) : text, options),
    );
  }

  /** Path and domain have to be those the cookie was set with. */
  public clearCookie(name: string, options?: BunCookieOptions | null): this {
    return this.cookie(name, '', { ...options, maxAge: null, expires: new Date(1) });
  }

  // cookie-parser leaves its secret on the request
  private signCookie(text: string): string {
    const secret: unknown = Reflect.get(this.req, 'secret');

    if (typeof secret !== 'string' || secret === '') throw new InvalidCookieError('secret');

    return `s:${SetCookie.sign(text, secret)}`;
  }

  public get(name: string): string | string[] | undefined {
    return this.getHeader(name);
  }

  /** An array gives Set-Cookie one line per item; other headers join the items. */
  public setHeader(name: string, value: HeaderValue): this {
    if (this.ownHeaders === null && typeof value !== 'object' && !this.headersSent) {
      const isSet = this.setCommon(name, value);

      if (isSet) return this;
    }

    const headers = this.openHeaders();

    if (typeof value === 'object') {
      headers.delete(name);

      return this.appendHeader(name, value);
    }

    headers.set(name, HeaderLine.read(name, value));

    return this;
  }

  private setCommon(name: string, value: string | number): boolean {
    const line = typeof value === 'string' ? value : HeaderLine.read(name, value);

    const next =
      this.commonHeaders.find(name, line) ??
      this.commonHeaders.add(name, HeaderLine.read(name, line));

    if (next === null) return false;

    this.commonHeaders = next;

    return true;
  }

  public appendHeader(name: string, value: HeaderValue): this {
    const headers = this.openHeaders();

    for (const line of [value].flat()) {
      headers.append(name, HeaderLine.read(name, line));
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

  /**
   * Gives a function that brings back the headers of now, for an answer that fails later.
   *
   * @internal
   */
  public saveHeaders(): () => void {
    const before = this.ownHeaders === null ? null : new Headers(this.ownHeaders);
    const { commonHeaders } = this;

    return () => {
      if (this.headersSent) return;

      this.ownHeaders = before;
      this.commonHeaders = commonHeaders;
    };
  }

  /** A copy, by names in lower case. */
  public getHeaders(): Record<string, string | string[] | undefined> {
    return this.readHeaders()?.toJSON() ?? {};
  }

  /** Sets each header of `Headers` or a `Map`. */
  public setHeaders(headers: Headers | ReadonlyMap<string, HeaderValue>): this {
    const seen = new Set<string>();

    // Headers, also those of a package, give each cookie by itself
    for (const [name, value] of headers) {
      if (seen.has(name)) this.appendHeader(name, value);
      else this.setHeader(name, value);

      seen.add(name);
    }

    return this;
  }

  /** Sends nothing, as Bun cannot; a client loses only some time without them. */
  public writeEarlyHints(_hints: unknown, callback?: () => void): void {
    if (callback !== undefined) queueMicrotask(callback);
  }

  /** Bun has told a client that waits for it already. */
  public writeContinue(callback?: () => void): void {
    this.writeEarlyHints(undefined, callback);
  }

  /** Sends nothing either. */
  public writeProcessing(callback?: () => void): void {
    this.writeEarlyHints(undefined, callback);
  }

  public addTrailers(_headers: unknown): never {
    throw new UnsupportedFeatureError('response.addTrailers()');
  }

  public getHeaderNames(): string[] {
    // Headers names "set-cookie" once per cookie
    return [...new Set(this.readHeaders()?.keys())];
  }

  public hasHeader(name: string): boolean {
    return this.readHeaders()?.has(name) ?? false;
  }

  public removeHeader(name: string): void {
    const isMissing =
      this.ownHeaders === null && !this.headersSent && !this.commonHeaders.shared.has(name);

    // Else an answer that has only what others have too would get headers of its own
    if (!isMissing) this.openHeaders().delete(name);
  }

  /** Objects, numbers and booleans go out as JSON, bytes and streams as binary, the rest as text. */
  public send(body?: unknown): this {
    if (body === undefined || body === null) {
      // After parts it is their end, and after the end nothing, as on Node
      if (this.headersSent) this.end();
      else this.sendEmpty();
    } else if (Reply.isBinary(body)) {
      this.sendBody(body, MediaType.octetStream);
    } else if (Reply.isStream(body)) {
      this.sendStream(Reply.openStream(body));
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

  /**
   * Sends a file by its absolute path, or one below the option "root", as Express does:
   * with its type, ETag and Last-Modified, answering 304 and ranges.
   *
   * Without a callback, a missing file reaches the exception filters as a 404.
   */
  public sendFile(path: string, callback?: BunSendFileCallback): void;
  public sendFile(
    path: string,
    options?: BunSendFileOptions | null,
    callback?: BunSendFileCallback,
  ): void;
  public sendFile(
    path: string,
    given?: BunSendFileOptions | BunSendFileCallback | null,
    callback?: BunSendFileCallback,
  ): void {
    const isCallback = typeof given === 'function';
    const settings = FileOptions.read(isCallback ? {} : (given ?? {}));

    FilePath.assertUsable(path, settings);

    void new SentFile(this, path, settings, (isCallback ? given : callback) ?? null).send();
  }

  private sendStream(file: StreamableFile): void {
    if (this.headersSent && !this.takesMore()) {
      // Nobody reads it, and it may still fail to open its file
      file
        .getStream()
        .on('error', () => undefined)
        .destroy();

      throw new ResponseAlreadySentError();
    }

    file.setErrorHandler((error, response) => {
      this.answerStreamError(error, response);
    });

    new FileReply(file, this).send();
  }

  // On Node a stream goes after what was written, unless it still had to set its type
  private takesMore(): boolean {
    const isOpen = !this.writableEnded && this.endedStatus === null;

    // Behind compression only the head tells that it has begun
    return (
      isOpen && this.headersSent && this.hasHeader(HttpHeader.contentType) && !this.forbidsBody()
    );
  }

  // The message may name a path on the server
  private answerStreamError(error: Error, response: FileErrorResponse): void {
    if (response.destroyed) return;

    if (response.headersSent) {
      this.cutOff();

      return;
    }

    const isDirectory = SendFileError.isDirectory(error);
    const status = isDirectory ? HttpStatus.NOT_FOUND : Reply.readErrorStatus(error);

    response.statusCode =
      status >= HttpErrors.lowest && status <= BunHttpResponse.highestStatus
        ? status
        : HttpStatus.INTERNAL_SERVER_ERROR;

    this.setHeader(HttpHeader.contentTypeOptions, 'nosniff');
    response.send(Reply.nameStatus(response.statusCode));
  }

  public json(value?: unknown): this {
    if (BunHttpResponse.isPlainJson(value) && !this.isSendReplaced() && this.isUntouched()) {
      this.assertStatus();

      // Not Response.json(), which hides how much there is for the client to take
      const text = JSON.stringify(JsonDates.write(value));

      this.answerWithText(text, this.commonHeaders.getJsonHead(this.statusCode));
    } else if (this.isSendReplaced() && !this.hasJsonPassedSend && !this.forbidsBody()) {
      this.jsonThroughSend(value);
    } else {
      if (!this.isWrapped()) this.assertStatus();

      // Made first: a value that cannot be sent must not leave its type to the error
      this.sendBody(JSON.stringify(JsonDates.write(value)), MediaType.jsonUtf8);
    }

    return this;
  }

  // Its own toJSON() may give nothing, for which Response.json() throws
  private static isPlainJson(value: unknown): value is object | null {
    if (typeof value !== 'object') return false;

    return value === null || !('toJSON' in value);
  }

  // Nothing was set that other answers do not have too
  private isUntouched(): boolean {
    return (
      this.ownHeaders === null &&
      !this.commonHeaders.hasType &&
      this.headStatus === null &&
      !this.isWrapped() &&
      !this.forbidsBody()
    );
  }

  private finishText(text: string): void {
    this.assertStatus();

    this.answerWithText(text, this.commonHeaders.getTextHead(this.statusCode));
  }

  private answerWithText(text: string, head: Response): void {
    this.answerWith(new Response(text, head), TimeLimits.isLarge(text));

    // Only now, as a second answer is refused
    this.sentHead = head;
  }

  /**
   * What a handler that returns nothing sends; middleware that replaced send() sees it too.
   *
   * @internal
   */
  public replyEmpty(): unknown {
    const isUnsent = this.sentResponse === null;

    if (isUnsent && this.isSendReplaced()) return this.send();

    return isUnsent && this.isWrapped() ? this.callReplacedEnd() : this.end();
  }

  // Middleware replaces it to log or change every body, as Express passes them all through it
  private isSendReplaced(): boolean {
    return this.send !== BunHttpResponse.prototype.send;
  }

  private jsonThroughSend(value: unknown): void {
    const text = JSON.stringify(JsonDates.write(value));

    if (this.headStatus === null) this.setDefaultType(text, MediaType.jsonUtf8);

    // A replacement that calls json() itself would otherwise never end
    this.hasJsonPassedSend = true;
    this.send(text);
  }

  /**
   * Sends a file as it is on the disk: Bun reads it, keeps its length and answers ranges.
   *
   * @internal
   */
  public sendBlob(file: Blob): void {
    // Without one, Bun tells the client the name the file has on the server
    if (!this.hasHeader(HttpHeader.contentDisposition)) {
      this.setHeader(HttpHeader.contentDisposition, BunHttpResponse.unnamedFile);
    }

    if (this.end === BunHttpResponse.prototype.end) {
      this.answerWithFile(file);

      return;
    }

    // As on Node, where the head leaves with the first part
    if (this.headStatus === null) this.callWriteHead();

    this.heldFile = file;

    try {
      this.callReplacedEnd();
    } catch (error) {
      // The head is out, so nobody else can answer any more
      if (this.hasHeldFile) this.answerWithFile(file);

      throw error;
    }
  }

  private answerWithFile(file: Blob): void {
    this.heldFile = null;

    // A small one leaves at once
    if (TimeLimits.isLargeSize(file.size)) this.req.noteLargeAnswer();

    this.answerWith(new Response(file, this.prepareHead()), true, true);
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

    const last = BunHttpResponse.readLast(body);
    const lastEncoding = typeof encoding === 'function' ? undefined : encoding;

    if (last !== null) Reply.assertChunk(last);

    if (this.isStreaming) this.endParts(last, lastEncoding);
    else if (this.heldFile !== null) this.answerWithFile(this.heldFile);
    else this.sendLast(last, lastEncoding);

    return this;
  }

  // As in Node, 0 and false are nothing to send
  private static readLast(
    body: string | BinaryBody | EndCallback | null | undefined,
  ): string | BinaryBody | null {
    if (typeof body === 'string') return body;

    return typeof body === 'function' || !body ? null : body;
  }

  // Never leads back to send(), as libraries call end() from a replacement of it
  private sendLast(body: string | BinaryBody | null, encoding: string | undefined): void {
    if (body === null || this.forbidsBody()) {
      this.dropContentType();
      this.finishWith(null);

      return;
    }

    if (typeof body === 'string' && encoding === undefined && this.isUntouched()) {
      this.finishText(body);

      return;
    }

    const isEncoded = typeof body === 'string' && BunHttpResponse.isOtherEncoding(encoding);

    const isTyped = this.headStatus !== null || this.hasHeader(HttpHeader.contentType);

    // Without a type a browser guesses one, and may run the body as HTML
    if (!isTyped) this.setHeader(HttpHeader.contentType, Reply.nameType(body, isEncoded));

    this.finishWith(isEncoded ? Buffer.from(body, encoding) : body);
  }

  private static isOtherEncoding(encoding: string | undefined): encoding is BufferEncoding {
    return (
      encoding !== undefined &&
      Buffer.isEncoding(encoding) &&
      !BunHttpResponse.defaultEncodings.has(encoding.toLowerCase())
    );
  }

  /**
   * Fixes the headers; they leave with the first part of the body. The status of an error set until
   * then still counts, so that it does not go out as a success.
   */
  public writeHead(
    statusCode: number,
    reasonOrHeaders?: string | HeaderList | null,
    headers?: HeaderList | null,
  ): this {
    if (this.headersSent) throw new ResponseAlreadySentError();

    this.statusCode = statusCode;

    // Bun has no reason phrase of our choice; a caller may pass on one that was never set
    const only = typeof reasonOrHeaders === 'string' ? null : reasonOrHeaders;

    this.writeHeaders(headers ?? only);
    this.assertStatus();
    this.headStatus = statusCode;

    return this;
  }

  // An object, or a list of names and values, flat or in pairs
  private writeHeaders(headers: HeaderList | null | undefined): void {
    const lines = BunHttpResponse.listHeaders(headers ?? {});

    // A name may come twice; what was set before gives way
    for (let index = 0; index < lines.length; index += 2) this.removeHeader(String(lines[index]));

    for (let index = 0; index < lines.length; index += 2) {
      const name = String(lines[index]);
      const value = lines[index + 1];

      // As setHeader() does: a typo must not send an empty one
      if (value === undefined) throw new InvalidHeaderValueError(name, true);

      this.appendHeader(name, value);
    }
  }

  // Names and values in turn; a value may be a list itself
  private static listHeaders(headers: HeaderList): readonly HeaderValue[] {
    if (!Array.isArray(headers)) return Object.entries(headers).flat();

    return Array.isArray(headers[0]) ? headers.flat() : headers;
  }

  /**
   * Node's own names, which express-session relies on.
   *
   * @internal
   */
  public get _header(): boolean {
    return this.headersSent;
  }

  /** @internal */
  public _implicitHeader(): void {
    this.callWriteHead();
  }

  /** Redirects with a 302 unless a status comes first. */
  public redirect(url: string): void;
  public redirect(statusCode: number, url: string): void;
  public redirect(...target: [url: string] | [statusCode: number, url: string]): void {
    const [first, second] = target;

    // Not by their number: a wrapper may pass on a second one that was never set
    const [statusCode, url] =
      second === undefined ? [HttpStatus.FOUND, first] : [Number(first), second];

    // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- it may be a URL, as Node takes one
    const text = String(url);

    // "/users//evil.example" is "//evil.example" for middleware on "/users"
    const isRest = text.startsWith('//') && this.req.looksLikeHost;
    const location = RedirectUrl.encode(isRest ? `/.${text}` : text);
    const note = RedirectNote.build(statusCode, location, this.req.headers[HttpHeader.accept]);

    // First of all, as logs read the status of the answer that is out
    if (this.headersSent) throw new ResponseAlreadySentError();

    this.status(statusCode);

    // Before the headers, which must not stay for the answer of the error
    // One that is a number may still be put right by whoever wraps the answer
    if (!this.isWrapped() || Number.isNaN(statusCode)) this.assertStatus();

    this.setHeader(HttpHeader.location, location);

    // The note depends on it
    VaryHeader.add(this, BunHttpResponse.varyOnAccept);

    if (note === null) {
      this.sendEmpty();
    } else {
      this.setHeader(HttpHeader.contentType, note.contentType);

      // Not send(), which middleware may have replaced to wrap what handlers send
      if (this.isWrapped()) this.endWrapped(note.body);
      else this.end(note.body);
    }
  }

  // A method, as an object whose prototype a library replaced has to fail here, not end silently
  private sendServerError(): void {
    this.statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    this.callReplacedEnd();
  }

  /**
   * Answers with a bare 500, or cuts an answer that has begun; also when a library broke the object.
   *
   * @internal
   */
  public static abandon(response: BunHttpResponse): void {
    try {
      if (response.isStreaming) response.destroy();
      else response.sendServerError();
    } catch {
      response.resolveResult?.(new Response(null, { status: HttpStatus.INTERNAL_SERVER_ERROR }));
    }
  }

  // Not those of the answer itself: Bun empties them once it is sent, and loggers ask after that
  private readHeaders(): Headers | null {
    if (this.sentHead !== null && !this.isCut) return this.sentHead.headers;

    return this.ownHeaders ?? (this.commonHeaders.isEmpty ? null : this.commonHeaders.shared);
  }

  private openHeaders(): Headers {
    if (this.headersSent) throw new ResponseAlreadySentError();

    return this.takeHeaders();
  }

  private takeHeaders(): Headers {
    this.ownHeaders ??= this.commonHeaders.copy();

    return this.ownHeaders;
  }

  /**
   * Whether a library replaced a method to see the parts of the body.
   *
   * @internal
   */
  public get isWatchedByPart(): boolean {
    return this.write !== BunHttpResponse.prototype.write;
  }

  /** @internal */
  protected override get hasHeldFile(): boolean {
    return this.heldFile !== null;
  }

  /**
   * Whether a library, such as compression, replaced a method to change or delay the answer.
   *
   * @internal
   */
  public isWrapped(): boolean {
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

    const isPlainText = typeof body === 'string' && defaultType === MediaType.plainText;

    if (isPlainText && this.isUntouched()) {
      this.finishText(body);

      return;
    }

    const isWrapped = this.isWrapped();

    // Before the type, which must not stay for the answer of the error
    if (!isWrapped) this.assertStatus();
    if (this.headStatus === null) this.setDefaultType(body, defaultType);

    if (isWrapped) this.endWrapped(body);
    else this.finishWith(body);
  }

  private endWrapped(body?: string | BinaryBody): void {
    const isSent = this.sentResponse !== null && !this.isCut;

    if (isSent || this.endedStatus !== null) throw new ResponseAlreadySentError();

    // Compression chooses by the size, and Bun adds it only at the end
    if (body !== undefined && this.headStatus === null) {
      this.setHeader(HttpHeader.contentLength, Buffer.byteLength(body));
    }

    // Libraries take a view of larger items for a list of numbers
    const hadHead = this.headStatus !== null;
    const outcome = this.callReplacedEnd(Reply.isBinary(body) ? Reply.viewBytes(body) : body);

    // Such libraries give false for a call after the end
    if (hadHead && outcome === false) {
      this.endedStatus = this.headStatus;

      throw new ResponseAlreadySentError();
    }

    // Compression sends it only later, and code that goes on after the answer must not change it
    if (this.headStatus !== null) this.endedStatus = this.finalStatus;
  }

  // Once the head is written only an error counts, as it must not go out as a success
  private get finalStatus(): number {
    const { endedStatus, headStatus, statusCode } = this;
    const isError = statusCode >= HttpErrors.lowest && statusCode <= BunHttpResponse.highestStatus;

    return endedStatus ?? (isError ? statusCode : (headStatus ?? statusCode));
  }

  /**
   * Ends the answer, also when middleware has replaced `end()` by one that works only once: without
   * this the client of a failed answer waits for ever.
   *
   * @internal
   */
  public callReplacedEnd(body?: string | BinaryBody): unknown {
    // One that the filter has set, not one left of the answer that failed
    const given = this.hasHeadFailed ? this.getHeader(HttpHeader.contentEncoding) : undefined;
    const encoding = given === this.failedEncoding ? undefined : given;
    const outcome = this.tryReplacedEnd(body);
    const isIgnored = outcome === false || outcome === undefined;
    const isUnanswered = isIgnored && this.headStatus === null && this.sentResponse === null;

    if (!this.hasHeadFailed || !isUnanswered) return outcome;

    this.writeReplacedHead();

    // A library that would have compressed it may set its own with the head
    if (encoding === undefined) this.takeHeaders().delete(HttpHeader.contentEncoding);
    else this.takeHeaders().set(HttpHeader.contentEncoding, String(encoding));

    this.sendLast(body ?? null, undefined);

    return this;
  }

  private noteFailedHead(): void {
    this.hasHeadFailed = true;
    this.failedEncoding = this.getHeader(HttpHeader.contentEncoding);
  }

  // Such libraries give false for a call they ignore, and others nothing
  private tryReplacedEnd(body?: string | BinaryBody): unknown {
    try {
      return this.end(body);
    } catch (error) {
      this.noteFailedHead();

      throw error;
    }
  }

  private dropContentType(): void {
    if (this.headersSent || !this.forbidsBody()) return;
    if (this.ownHeaders === null && !this.commonHeaders.hasType) return;

    this.takeHeaders().delete(HttpHeader.contentType);
  }

  private finishWith(body: string | BinaryBody | null): void {
    const head = this.prepareHead();

    // A listener of the headers may have changed the status
    const isBodiless = body !== null && this.forbidsBody();

    this.answerWith(new Response(isBodiless ? null : body, head), TimeLimits.isLarge(body));
  }

  // Libraries add their headers in a writeHead() of their own
  protected override prepareHead(): ResponseInit {
    this.writeReplacedHead();

    return this.buildInit();
  }

  private writeReplacedHead(): void {
    const isReplaced = this.writeHead !== BunHttpResponse.prototype.writeHead;

    if (isReplaced && this.headStatus === null) this.callWriteHead();
  }

  private callWriteHead(): void {
    try {
      this.writeHead(this.statusCode);
    } catch (error) {
      this.noteFailedHead();

      throw error;
    }
  }

  private setDefaultType(body: string | BinaryBody, defaultType: string): void {
    // The first parts may still wait for the rest, with the headers they began with
    if (this.headersSent) return;

    const headers = this.takeHeaders();
    const contentType = headers.get(HttpHeader.contentType);

    if (contentType === null) {
      headers.set(HttpHeader.contentType, defaultType);
    } else if (typeof body === 'string') {
      headers.set(HttpHeader.contentType, MediaType.addCharset(contentType));
    }
  }

  /** @internal */
  public override forbidsBody(): boolean {
    return BunHttpResponse.bodilessStatuses.has(this.finalStatus);
  }

  private buildInit(): ResponseInit {
    if (this.headStatus === null) this.assertStatus();

    const { ownHeaders, finalStatus: status } = this;

    return ownHeaders === null
      ? this.commonHeaders.getHead(status)
      : { status, headers: ownHeaders };
  }

  /**
   * Throws for a status Bun would not send: it takes an undefined one for a 200.
   *
   * @internal
   */
  public assertStatus(): void {
    const { lowestStatus, highestStatus } = BunHttpResponse;

    if (!(this.statusCode >= lowestStatus && this.statusCode <= highestStatus)) {
      this.noteFailedHead();

      throw new InvalidStatusCodeError(this.statusCode, lowestStatus, highestStatus);
    }
  }
}
