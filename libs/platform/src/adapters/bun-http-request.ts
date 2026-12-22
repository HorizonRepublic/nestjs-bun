import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { RouteTable } from '../router/route-table.ts';
import type { QueryParser } from '../types/options.ts';
import type { RequestHeaders, RequestServer } from '../types/request.ts';
import type { RouteParams } from '../types/route.ts';
import { BunHttpResponse } from './bun-http-response.ts';
import { BunHttpServer } from './bun-http-server.ts';
import { ClientConnection } from './client-connection.ts';
import { HttpHeader } from './utils/http-header.ts';

/**
 * The request Nest handlers receive: the Web `Request` plus the fields Nest reads and writes.
 * `body` and `hosts` are public and writable because Nest assigns them.
 */
export class BunHttpRequest {
  // Separators of an absolute URL and of a Host header
  private static readonly authorityStart = '//';
  private static readonly pathStart = '/';
  private static readonly queryStart = '?';
  private static readonly ipv6HostStart = '[';
  private static readonly ipv6HostEnd = ']';
  private static readonly portSeparator = ':';

  // What an application waits for itself; pipe() and body parsers begin with other events
  private static readonly lastEvents: ReadonlySet<unknown> = new Set(['close', 'aborted']);

  private static readonly http = 'http';
  private static readonly https = 'https';

  public readonly webRequest: Request;
  public readonly originalMethod: string;

  /** Middleware may change it, which then picks another route. */
  public method: string;

  /** For code that only holds the request, such as a request-scoped provider. */
  public readonly res: BunHttpResponse;

  /** Those of the route now running: each route that next() reaches sets its own. */
  public params: RouteParams;
  public body: unknown;

  /** The bytes of the body, kept with Nest's "rawBody" option. */
  public rawBody: Buffer | undefined;
  public hosts: RouteParams | undefined;

  /** The path the running middleware is mounted on, as sent; empty elsewhere. */
  public baseUrl: string;
  private readonly server: RequestServer;
  private readonly parseQuery: QueryParser;
  private cachedOriginalUrl: string | undefined;
  private changedUrl: string | null;
  private mountedUrl: string | undefined;
  private mountPath: string;
  private hasAddedSlash: boolean;
  private cachedQuery: Record<string, unknown> | undefined;
  private cachedHeaders: RequestHeaders | undefined;
  private cachedSocket: ClientConnection | undefined;

  public constructor(
    webRequest: Request,
    params: RouteParams,
    server: RequestServer,
    parseQuery: QueryParser,
  ) {
    this.webRequest = webRequest;
    this.originalMethod = webRequest.method;
    this.method = this.originalMethod;
    this.res = new BunHttpResponse(this);
    this.params = params;
    this.body = undefined;
    this.rawBody = undefined;
    this.hosts = undefined;
    this.baseUrl = '';
    this.server = server;
    this.parseQuery = parseQuery;
    this.cachedOriginalUrl = undefined;
    this.changedUrl = null;
    this.mountedUrl = undefined;
    this.mountPath = '';
    this.hasAddedSlash = false;
    this.cachedQuery = undefined;
    this.cachedHeaders = undefined;
    this.cachedSocket = undefined;
  }

  /** Path and query string, without the origin and the path of a mounted middleware. */
  public get url(): string {
    if (this.mountedUrl !== undefined) return this.mountedUrl;

    // Not "??": a missing new value must not bring the original route back
    if (this.changedUrl !== null) return this.changedUrl;

    return this.originalUrl;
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

  /** The URL as sent, whatever middleware did to url. */
  public get originalUrl(): string {
    this.cachedOriginalUrl ??= BunHttpRequest.readTarget(this.webRequest.url);

    return this.cachedOriginalUrl;
  }

  /** Makes url relative to the first characters of the path; 0 gives the whole one back. */
  public mountAt(end: number): void {
    if (end === 0 && this.mountedUrl === undefined) return;

    this.mountedUrl = undefined;
    this.mountPath = this.url.slice(0, end);
    this.baseUrl = this.mountPath;

    if (end === 0) return;

    const rest = this.url.slice(end);

    this.hasAddedSlash = !rest.startsWith(BunHttpRequest.pathStart);
    this.mountedUrl = this.hasAddedSlash ? `${BunHttpRequest.pathStart}${rest}` : rest;
  }

  /** Path and query of a request URL; without a usable Host, Bun gives them alone. */
  public static readTarget(url: string): string {
    if (url.startsWith(BunHttpRequest.pathStart)) return url;

    const separator = BunHttpRequest.authorityStart;
    const hostStart = url.indexOf(separator) + separator.length;

    return url.slice(url.indexOf(BunHttpRequest.pathStart, hostStart));
  }

  public static cutQuery(target: string): string {
    const queryStart = target.indexOf(BunHttpRequest.queryStart);

    return queryStart === -1 ? target : target.slice(0, queryStart);
  }

  /** The path as routes see it: decoded, but "%2F" and other reserved characters stay. */
  public get path(): string {
    const path = BunHttpRequest.cutQuery(this.url);

    try {
      return RouteTable.decodeKeepingReserved(path);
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

      this.cachedQuery = this.parseQuery(queryStart === -1 ? '' : url.slice(queryStart + 1));
    }

    return this.cachedQuery;
  }

  /** Nest code may replace the query, as on NodeAdapter's request. */
  public set query(value: Record<string, unknown>) {
    this.cachedQuery = value;
  }

  /** Header names in lower case. */
  public get headers(): RequestHeaders {
    this.cachedHeaders ??= this.readHeaders().toJSON();

    return this.cachedHeaders;
  }

  /** One header, in any letter case; "referrer" finds "referer" too, as in Express. */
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

  /** Not supported yet: multer and busboy read an upload as a stream; the request gets a 500. */
  public on(event?: string): this {
    return this.refuseListener(event);
  }

  /** Not supported yet, like `on()` and the rest of a stream below. */
  public once(event?: string): this {
    return this.refuseListener(event);
  }

  public addListener(): this {
    return this.refuseStream();
  }

  public pipe<Destination>(destination: Destination): Destination {
    this.refuseStream();

    return destination;
  }

  public read(): null {
    this.refuseStream();

    return null;
  }

  public resume(): this {
    return this.refuseStream();
  }

  public destroy(): this {
    return this.refuseStream();
  }

  /** Nothing is attached, so there is nothing to undo. */
  public unpipe(): this {
    return this;
  }

  public pause(): this {
    return this;
  }

  public off(): this {
    return this;
  }

  public removeListener(): this {
    return this;
  }

  public listeners(): unknown[] {
    return [];
  }

  // An error keeps the route from running when a guard waits for the client to leave
  private refuseListener(event: string | undefined): this {
    if (!this.res.headersSent && BunHttpRequest.lastEvents.has(event)) {
      throw new UnsupportedFeatureError(`The "${event}" event of the request`);
    }

    return this.refuseStream();
  }

  private refuseStream(): this {
    this.res.refuse('Reading the request as a stream');

    return this;
  }

  /** Same as `get()`. */
  public header(name: string): string | string[] | undefined {
    return this.get(name);
  }

  /** The Web headers; Bun forgets them once it answers, unless they were read before. */
  public readHeaders(): Headers {
    return this.webRequest.headers;
  }

  /** Host header without the port; brackets are kept for IPv6 hosts. */
  public get hostname(): string | undefined {
    const host = this.readHeaders().get(HttpHeader.host);

    if (host === null) return undefined;

    // An IPv6 host has colons inside its brackets; the port colon follows them
    const isIpv6Host = host.startsWith(BunHttpRequest.ipv6HostStart);
    const portSearchStart = isIpv6Host ? host.indexOf(BunHttpRequest.ipv6HostEnd) : 0;
    const portStart = host.indexOf(BunHttpRequest.portSeparator, portSearchStart);

    return portStart === -1 ? host : host.slice(0, portStart);
  }

  /** One object per request, as Nest keeps its listeners by it. */
  public get socket(): ClientConnection {
    this.cachedSocket ??= new ClientConnection(this.webRequest.signal);

    return this.cachedSocket;
  }

  /** Address of the client socket; `undefined` once the response is sent. */
  public get ip(): string | undefined {
    return this.server.requestIP(this.webRequest)?.address;
  }

  /** Always empty: proxy headers are not trusted. */
  public get ips(): string[] {
    return [];
  }

  public get protocol(): string {
    return this.server.protocol ?? BunHttpRequest.http;
  }

  public get secure(): boolean {
    return this.protocol === BunHttpRequest.https;
  }

  /** Runs right before the answer leaves; the handler may still want the headers after it. */
  public settle(): void {
    this.readHeaders();
    this.server.timeout(this.webRequest, BunHttpServer.idleTimeout);
  }
}
