import { BodyReader } from '../body-parser/body-reader.ts';
import { PathDecoder } from '../router/path-decoder.ts';
import { RequestTarget } from '../router/request-target.ts';
import type {
  RequestApp,
  BunHttpHeaders,
  RequestRoute,
  RequestServer,
  RequestSettings,
} from '../types/request.ts';
import type { RouteParams } from '../types/route.ts';
import { BunHttpResponse } from './bun-http-response.ts';
import { ClientConnection } from './client-connection.ts';
import { ProxyTrust } from './proxy-trust.ts';
import { RequestStream } from './request-stream.ts';
import { HttpHeader } from './utils/http-header.ts';
import { TimeLimits } from './utils/time-limits.ts';
import { TypeMatch } from './utils/type-match.ts';

/**
 * The request Nest handlers receive: the Web `Request` plus the fields Nest reads and writes,
 * and a readable stream for Node's libraries.
 * `body` and `hosts` are public and writable because Nest assigns them.
 *
 * @publicApi
 */
export class BunHttpRequest extends RequestStream {
  // Separators of a URL and of a Host header
  private static readonly pathStart = '/';
  private static readonly hostStart = '//';

  // What an address in a redirect would lose or read as "/"
  // oxlint-disable-next-line no-control-regex -- these are what it looks for
  private static readonly unsafeCharacter = /[\\\u0000-\u001f\u007f]/g;
  private static readonly queryStart = '?';
  private static readonly ipv6HostStart = '[';
  private static readonly ipv6HostEnd = ']';
  private static readonly portSeparator = ':';

  private static readonly http = 'http';
  private static readonly https = 'https';

  public readonly originalMethod: string;

  /** Middleware may change it, which then picks another route. */
  public method: string;

  /** For code that only holds the request, such as a request-scoped provider. */
  public override readonly res: BunHttpResponse;

  /** Those of the route now running: each path that next() reaches sets its own, for all its handlers. */
  public params: RouteParams;
  public body: unknown;

  /** The bytes of the body, kept with Nest's "rawBody" option. */
  public rawBody: Buffer | undefined;
  public hosts: RouteParams | undefined;

  /**
   * The path the running middleware is mounted on; empty elsewhere. Decoded as `path` is, but for a
   * backslash and control characters, which a browser would not leave alone in a redirect.
   */
  public baseUrl: string;

  /** The route now running, as registered, for code that reports by route; none before it. */
  public route: RequestRoute | undefined;

  // Whether any code of the application has got it, which may read it after the answer
  private isShown: boolean;
  private isForgotten: boolean;
  private cachedTarget: string | undefined;
  private changedUrl: string | null;
  private mountedUrl: string | undefined;
  private mountPath: string;
  private hasAddedSlash: boolean;

  // Before the middleware there has changed its URL
  private hadHostStart: boolean;

  // By a request hook, when there is one, which may also name another URL as the one sent
  private keptUrl: string | null;
  private isUrlNamed: boolean;
  private isInHook: boolean;
  private cachedQuery: Record<string, unknown> | undefined;
  private cachedHeaders: BunHttpHeaders | undefined;
  private cachedSocket: ClientConnection | undefined;
  private cachedSignal: AbortSignal | undefined;

  /** @internal */
  public constructor(
    webRequest: Request,
    params: RouteParams,
    server: RequestServer,
    settings: RequestSettings,
    target?: string,
  ) {
    super(webRequest, server, settings);
    this.originalMethod = webRequest.method;
    this.method = this.originalMethod;
    this.res = new BunHttpResponse(this);
    this.params = params;
    this.body = undefined;
    this.rawBody = undefined;
    this.hosts = undefined;
    this.baseUrl = '';
    this.route = undefined;
    this.isShown = false;
    this.isForgotten = false;
    this.cachedTarget = target;
    this.changedUrl = null;
    this.mountedUrl = undefined;
    this.mountPath = '';
    this.hasAddedSlash = false;
    this.hadHostStart = false;
    this.keptUrl = null;
    this.isUrlNamed = false;
    this.isInHook = false;
    this.cachedQuery = undefined;
    this.cachedHeaders = undefined;
    this.cachedSocket = undefined;
    this.cachedSignal = undefined;
  }

  /** Path and query string, without the origin and the path of a mounted middleware. */
  public get url(): string {
    if (this.mountedUrl !== undefined) return this.mountedUrl;

    // Not "??": a missing new value must not bring the original route back
    if (this.changedUrl !== null) return this.changedUrl;

    return this.target;
  }

  /** Middleware may change it, which then picks another route; relative to the mount path too. */
  public set url(value: string) {
    if (this.mountedUrl === undefined) {
      this.changedUrl = value;

      return;
    }

    this.mountedUrl = value;
    this.changedUrl = `${this.mountPath}${this.hasAddedSlash ? value.slice(1) : value}`;
  }

  /**
   * The URL as sent, which nothing can change: routes are looked up by it.
   *
   * @internal
   */
  public get target(): string {
    this.cachedTarget ??= RequestTarget.parse(this.webRequest.url).text;

    return this.cachedTarget;
  }

  /**
   * The URL as sent, or as a request hook left it, whatever middleware did to url; Bun escapes
   * characters such as "<" in it. As on Node, not set yet within a request hook: use url there.
   */
  public get originalUrl(): string {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as on Node, nobody has set it yet
    return this.isInHook ? (undefined as unknown as string) : this.requestedUrl;
  }

  /** Routers written for Node set it to what it is. */
  public set originalUrl(value: string) {
    Object.defineProperty(this, 'originalUrl', {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }

  /**
   * Makes url relative to the first characters of the path; 0 gives the whole one back.
   *
   * @internal
   */
  public mountAt(end: number): void {
    if (end === 0 && this.mountedUrl === undefined) return;

    this.mountedUrl = undefined;
    this.mountPath = this.url.slice(0, end);
    this.baseUrl = `${this.bunServer.frontBase ?? ''}${this.decodeMount()}`;

    if (end === 0) return;

    const rest = this.url.slice(end);

    this.hasAddedSlash = !rest.startsWith(BunHttpRequest.pathStart);
    this.hadHostStart = rest.startsWith(BunHttpRequest.hostStart);
    this.mountedUrl = this.hasAddedSlash ? `${BunHttpRequest.pathStart}${rest}` : rest;
  }

  // As routes are compared: who asks for "/admin" has to see it for "/%61dmin" too
  private decodeMount(): string {
    const { mountPath: path } = this;
    const isEscaped = path.includes('%');

    // What Bun gives has no backslash and no control characters
    if (!isEscaped && this.changedUrl === null) return path;

    const decoded = isEscaped ? PathDecoder.decodeKeepingReserved(path) : path;

    return decoded.replace(BunHttpRequest.unsafeCharacter, encodeURIComponent);
  }

  /**
   * Whether the rest of the path below a mount path may look like the address of another site: a
   * redirect made from it must not lead there.
   *
   * @internal
   */
  public get looksLikeHost(): boolean {
    return (
      this.mountedUrl !== undefined &&
      (this.hadHostStart || this.mountedUrl.startsWith(BunHttpRequest.hostStart))
    );
  }

  /**
   * What the client asks for: the URL as sent, or as a request hook left it.
   *
   * @internal
   */
  public get requestedUrl(): string {
    if (this.isInHook) return this.nameUrl() ?? this.url;

    return (this.isUrlNamed ? null : this.bunServer.frontUrl) ?? this.servedUrl;
  }

  /**
   * The same without what another server in front has cut from it.
   *
   * @internal
   */
  public get servedUrl(): string {
    return this.keptUrl ?? this.target;
  }

  // That of a hook, or of a server in front
  private nameUrl(): string | null {
    const named: unknown = Object.hasOwn(this, 'originalUrl') ? this.originalUrl : null;

    return typeof named === 'string' ? named : null;
  }

  /**
   * As on Node, "originalUrl" is set only behind a request hook, which may set it first.
   *
   * @internal
   */
  public enterHook(): void {
    this.isInHook = true;
  }

  /**
   * Also for a hook that has failed, or that answers by itself and whose answer fails.
   *
   * @internal
   */
  public leaveHook(): void {
    if (!this.isInHook) return;

    this.isInHook = false;
    this.keepUrl();
  }

  /**
   * The URL a hook or a listener of the server has left counts as the one sent, unless it has named
   * another.
   *
   * @internal
   */
  public keepUrl(): void {
    const named = this.nameUrl();

    // Also when it has taken away the one of a server in front: the URL itself counts then
    this.isUrlNamed = (named ?? undefined) !== this.bunServer.frontUrl;

    const own: unknown = this.originalUrl;

    // Set again, as on Node, also for a server in front, which shares it
    if (own === undefined) {
      if (this.bunServer.frontUrl === undefined) Reflect.deleteProperty(this, 'originalUrl');
      else this.originalUrl = this.url;
    }

    const kept: unknown = (this.isUrlNamed ? named : null) ?? this.url;

    // Another value routes nowhere, and must not break the filters that tell of it
    this.keptUrl = typeof kept === 'string' ? kept : null;
  }

  /** The path as routes see it: decoded, but "%2F" and other reserved characters stay. */
  public get path(): string {
    const path = RequestTarget.cutQuery(this.url);

    try {
      return PathDecoder.decodeKeepingReserved(path);
    } catch {
      // Reaches no route, but the exception filter may still log it
      return path;
    }
  }

  /** The parsed query string; flat by default, or what the adapter's querystringParser returns. */
  public get query(): Record<string, unknown> {
    // Kept when url changes, as on NodeAdapter: parsing again would undo what a sanitizer removed
    if (this.cachedQuery === undefined) {
      const url = this.url;
      const queryStart = url.indexOf(BunHttpRequest.queryStart);

      this.cachedQuery = this.adapterSettings.parseQuery(
        queryStart === -1 ? '' : url.slice(queryStart + 1),
      );
    }

    return this.cachedQuery;
  }

  /** Nest code may replace the query, as on NodeAdapter's request. */
  public set query(value: Record<string, unknown>) {
    this.cachedQuery = value;
  }

  /** Header names in lower case. */
  public get headers(): BunHttpHeaders {
    this.cachedHeaders ??= this.collectHeaders();

    return this.cachedHeaders;
  }

  // Bun.serve hands over no body of a GET, and code for Node would wait for one that is announced
  private collectHeaders(): BunHttpHeaders {
    const headers = this.readHeaders().toJSON();

    if (BodyReader.isForbidden(this.webRequest.method)) {
      if (HttpHeader.contentLength in headers) delete headers[HttpHeader.contentLength];
      if (HttpHeader.transferEncoding in headers) delete headers[HttpHeader.transferEncoding];
    }

    return headers;
  }

  /** Middleware may replace them; the body parsers go by those that were sent. */
  public set headers(value: BunHttpHeaders) {
    this.cachedHeaders = value;
  }

  /** One header, in any letter case; "referrer" finds "referer" too, as in Express. */
  public get(name: 'set-cookie' | 'Set-Cookie'): string[] | undefined;
  public get(name: string): string | undefined;
  public get(name: string): string | string[] | undefined {
    const lowerCaseName = name.toLowerCase();
    const isReferer = lowerCaseName === HttpHeader.referer || lowerCaseName === HttpHeader.referrer;

    // An empty one must not hide the other
    if (isReferer) {
      return [this.headers[HttpHeader.referrer], this.headers[HttpHeader.referer]].find(Boolean);
    }

    // Not the Web headers: a guard may have changed this object
    return Object.hasOwn(this.headers, lowerCaseName) ? this.headers[lowerCaseName] : undefined;
  }

  /** Same as `get()`. */
  public header(name: 'set-cookie' | 'Set-Cookie'): string[] | undefined;
  public header(name: string): string | undefined;
  public header(name: string): string | string[] | undefined {
    return this.get(name);
  }

  /**
   * The Web headers; Bun forgets them once it answers, unless they were read before.
   *
   * @internal
   */
  public readHeaders(): Headers {
    return this.webRequest.headers;
  }

  /**
   * One by its lower-case name, as middleware left it; does not build the object of all of them.
   *
   * @internal
   */
  public readHeader(name: string): string | undefined {
    const value = this.readRawHeader(name);

    return typeof value === 'string' ? value : undefined;
  }

  /**
   * The same, but whatever middleware has put there, such as a number.
   *
   * @internal
   */
  public readRawHeader(name: string): unknown {
    if (this.cachedHeaders !== undefined) return this.cachedHeaders[name];

    const isOfBody = name === HttpHeader.contentLength || name === HttpHeader.transferEncoding;

    if (isOfBody && BodyReader.isForbidden(this.webRequest.method)) return undefined;

    return this.readHeaders().get(name) ?? undefined;
  }

  // Null unless it came from a trusted proxy
  private readForwarded(name: string): string | null {
    if (!this.adapterSettings.proxies.isOn) return null;

    const value = this.readHeader(name);

    return value && this.adapterSettings.proxies.isProxy(this.socket.remoteAddress)
      ? ProxyTrust.readFirst(value)
      : null;
  }

  /**
   * Compares the type of the body with "json", "text/*" or "+json": gives the first that fits,
   * false for none and null without a body.
   */
  public is(...types: readonly (string | readonly string[])[]): string | false | null {
    // One of no bytes counts too, as in Express
    const hasBody =
      this.readHeader(HttpHeader.transferEncoding) !== undefined ||
      this.readHeader(HttpHeader.contentLength) !== undefined;

    if (!hasBody) return null;

    return TypeMatch.find(this.readHeader(HttpHeader.contentType), types.flat());
  }

  /** The host the client asked for, without the port; brackets are kept for IPv6 hosts. */
  public get hostname(): string | undefined {
    const host = this.readForwarded(HttpHeader.forwardedHost) ?? this.readHeader(HttpHeader.host);

    if (!host) return undefined;

    // An IPv6 host has colons inside its brackets; the port colon follows them
    const isIpv6Host = host.startsWith(BunHttpRequest.ipv6HostStart);
    const portSearchStart = isIpv6Host ? host.indexOf(BunHttpRequest.ipv6HostEnd) : 0;
    const portStart = host.indexOf(BunHttpRequest.portSeparator, portSearchStart);

    return portStart === -1 ? host : host.slice(0, portStart);
  }

  // Assignable, as on Node
  private replaceMember(name: string, value: unknown): void {
    Object.defineProperty(this, name, { value, writable: true, configurable: true });
  }

  /** Always 1.1: Bun does not tell. */
  public get httpVersion(): string {
    return `${this.httpVersionMajor}.${this.httpVersionMinor}`;
  }

  public set httpVersion(value: string) {
    this.replaceMember('httpVersion', value);
  }

  public get httpVersionMajor(): number {
    return 1;
  }

  public set httpVersionMajor(value: number) {
    this.replaceMember('httpVersionMajor', value);
  }

  public get httpVersionMinor(): number {
    return 1;
  }

  public set httpVersionMinor(value: number) {
    this.replaceMember('httpVersionMinor', value);
  }

  /** Names and values in turn; the names in lower case, as Bun gives them. */
  public get rawHeaders(): string[] {
    return Object.entries(this.headers).flatMap(([name, value]) =>
      [value].flat().flatMap((line) => [name, line]),
    );
  }

  public set rawHeaders(value: string[]) {
    this.replaceMember('rawHeaders', value);
  }

  public get headersDistinct(): Record<string, string[]> {
    return Object.fromEntries(
      Object.entries(this.headers).map(([name, value]) => [name, [value].flat()]),
    );
  }

  public set headersDistinct(value: Record<string, string[]>) {
    this.replaceMember('headersDistinct', value);
  }

  /** Always empty: Bun drops them. */
  public get trailers(): Record<string, string> {
    return {};
  }

  public set trailers(value: Record<string, string>) {
    this.replaceMember('trailers', value);
  }

  /** As `trailers`, always empty. */
  public get rawTrailers(): string[] {
    return [];
  }

  public set rawTrailers(value: string[]) {
    this.replaceMember('rawTrailers', value);
  }

  /** Whether the client asks for another protocol, such as WebSocket, and a gateway takes it. */
  public get upgrade(): boolean {
    return false;
  }

  public set upgrade(value: boolean) {
    this.replaceMember('upgrade', value);
  }

  /** As `trailers`, always empty. */
  public get trailersDistinct(): Record<string, string[]> {
    return {};
  }

  public set trailersDistinct(value: Record<string, string[]>) {
    this.replaceMember('trailersDistinct', value);
  }

  /** Aborted when the client leaves before its answer, or is cut: `fetch(url, { signal: request.signal })`. */
  public get signal(): AbortSignal {
    this.cachedSignal ??= this.followAnswer();

    return this.cachedSignal;
  }

  // Not the one of Bun, which does not hear of an answer that we cut ourselves
  private followAnswer(): AbortSignal {
    const leaving = new AbortController();

    const { socket, res, webRequest } = this;

    // After a complete answer the socket may end by itself, which cuts nothing
    if (webRequest.signal.aborted || (socket.destroyed && !res.writableFinished)) leaving.abort();
    else {
      this.res.once('close', () => {
        if (!this.res.writableFinished) leaving.abort();
      });
    }

    return leaving.signal;
  }

  public set signal(value: AbortSignal) {
    this.replaceMember('signal', value);
  }

  /** One object per request, as Nest keeps its listeners by it. */
  public get socket(): ClientConnection {
    this.cachedSocket ??= new ClientConnection(
      this.webRequest,
      this.bunServer,
      this.adapterSettings.getServer(),
      this.res,
    );

    return this.cachedSocket;
  }

  /** Node's streams set it to null, to destroy the request but not its connection. */
  public set socket(value: ClientConnection | null) {
    this.isDetached = value === null;
  }

  /** Node's older name for the socket. */
  public get connection(): ClientConnection {
    return this.socket;
  }

  /** Another name of the socket that Node has. */
  public get client(): ClientConnection {
    return this.socket;
  }

  public set client(value: ClientConnection) {
    this.replaceMember('client', value);
  }

  /** The client: the peer of the socket, or whom trusted proxies name. */
  public get ip(): string | undefined {
    return this.listForwarded().at(-1) ?? this.socket.remoteAddress;
  }

  /**
   * Bun forgets the address with the answer, but loggers want it after that.
   *
   * @internal
   */
  public rememberClient(): void {
    this.socket.rememberAddress();
  }

  /** From the client to the closest proxy, without the peer; empty without "trustProxy". */
  public get ips(): string[] {
    return this.listForwarded().toReversed();
  }

  private listForwarded(): readonly string[] {
    if (!this.adapterSettings.proxies.isOn) return [];

    return this.adapterSettings.proxies.listForwarded(
      this.socket.remoteAddress,
      this.readHeader(HttpHeader.forwardedFor),
    );
  }

  /** What the client used: "http", "https", or what a trusted proxy says. */
  public get protocol(): string {
    return (
      this.readForwarded(HttpHeader.forwardedProto) ??
      this.bunServer.protocol ??
      BunHttpRequest.http
    );
  }

  /** Tells middleware written for Express the "trust proxy" setting. */
  public get app(): RequestApp {
    return this.adapterSettings.proxies.app;
  }

  public get secure(): boolean {
    return this.protocol === BunHttpRequest.https;
  }

  /**
   * Hands an error to the exception filters from where nothing would catch it.
   *
   * @internal
   */
  public reportError(error: unknown): void {
    this.adapterSettings.reportError(error, this);
  }

  /**
   * For an answer sent in parts, until settle().
   *
   * @internal
   */
  public liftTimeout(): void {
    const { body } = this.adapterSettings.limits;

    // The client has to send the next part in time, whatever the answer does
    this.bunServer.timeout(this.webRequest, this.awaitsPart ? body : TimeLimits.none);
  }

  /**
   * For a large file or stream, which a closing server has to wait for.
   *
   * @internal
   */
  public noteLargeAnswer(): void {
    this.adapterSettings.getServer()?.noteLargeAnswer();
  }

  /**
   * For a large answer sent whole: only over TLS does Bun count it as over before its last bytes are out.
   *
   * @internal
   */
  public noteLargeWhole(): void {
    if (this.bunServer.protocol === BunHttpRequest.https) this.noteLargeAnswer();
  }

  /**
   * Has to be called before code of the application gets the request in any way.
   *
   * @internal
   */
  public show(): void {
    this.isShown = true;
    this.isForgotten = false;
  }

  /**
   * Whether code of the application has got the request already.
   *
   * @internal
   */
  public get wasShown(): boolean {
    return this.isShown;
  }

  /**
   * For a route that did not get it either: nobody can ask for its headers any more.
   *
   * @internal
   */
  public forget(): void {
    this.isForgotten = !this.isShown;
  }

  /**
   * For an answer that was cut: its client may hold the connection, also without an idle limit.
   *
   * @internal
   */
  public endSoon(): void {
    this.bunServer.timeout(this.webRequest, TimeLimits.shortest);
  }

  /**
   * Runs right before the answer leaves; the handler may still want the headers after it.
   *
   * @internal
   */
  public settle(isLarge = false): void {
    const { body, idle, download } = this.adapterSettings.limits;
    const limit = isLarge ? download : idle;

    if (isLarge) this.noteLargeWhole();

    if (!this.isForgotten) this.readHeaders();

    // Many clients read the answer only once they have sent everything. Without a limit for bodies
    // a connection would stay for good
    const maySend = body !== TimeLimits.none && (this.awaitsPart || this.isSending);

    this.bunServer.timeout(this.webRequest, maySend ? TimeLimits.pickLonger(limit, body) : limit);
  }
}
