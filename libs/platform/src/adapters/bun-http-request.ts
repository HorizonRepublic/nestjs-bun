import type { QueryParser } from '../types/options.ts';
import type { ClientAddressLookup, RequestHeaders } from '../types/request.ts';
import type { RouteParams } from '../types/route.ts';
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

  public readonly webRequest: Request;
  public readonly method: string;

  /** Those of the route now running: each route that next() reaches sets its own. */
  public params: RouteParams;
  public body: unknown;
  public hosts: RouteParams | undefined;
  private readonly server: ClientAddressLookup;
  private readonly parseQuery: QueryParser;
  private cachedUrl: string | undefined;
  private cachedQuery: Record<string, unknown> | undefined;
  private cachedHeaders: RequestHeaders | undefined;
  private cachedSocket: ClientConnection | undefined;

  public constructor(
    webRequest: Request,
    params: RouteParams,
    server: ClientAddressLookup,
    parseQuery: QueryParser,
  ) {
    this.webRequest = webRequest;
    this.method = webRequest.method;
    this.params = params;
    this.body = undefined;
    this.hosts = undefined;
    this.server = server;
    this.parseQuery = parseQuery;
    this.cachedUrl = undefined;
    this.cachedQuery = undefined;
    this.cachedHeaders = undefined;
    this.cachedSocket = undefined;
  }

  /** Path and query string, without the origin. */
  public get url(): string {
    this.cachedUrl ??= BunHttpRequest.readTarget(this.webRequest.url);

    return this.cachedUrl;
  }

  /** Path and query of a request URL; without a usable Host, Bun gives them alone. */
  public static readTarget(url: string): string {
    if (url.startsWith(BunHttpRequest.pathStart)) return url;

    const separator = BunHttpRequest.authorityStart;
    const hostStart = url.indexOf(separator) + separator.length;

    return url.slice(url.indexOf(BunHttpRequest.pathStart, hostStart));
  }

  public get originalUrl(): string {
    return this.url;
  }

  /** The parsed query string; flat by default, or what the adapter's querystringParser returns. */
  public get query(): Record<string, unknown> {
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
}
