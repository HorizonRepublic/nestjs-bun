import type { ClientAddressLookup, RequestHeaders } from '../types/request.ts';
import type { RouteParams } from '../types/route.ts';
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
  public readonly params: RouteParams;
  public body: unknown;
  public hosts: RouteParams | undefined;
  private readonly server: ClientAddressLookup;
  private cachedUrl: string | undefined;
  private cachedQuery: Record<string, string> | undefined;
  private cachedHeaders: RequestHeaders | undefined;

  public constructor(webRequest: Request, params: RouteParams, server: ClientAddressLookup) {
    this.webRequest = webRequest;
    this.method = webRequest.method;
    this.params = params;
    this.body = undefined;
    this.hosts = undefined;
    this.server = server;
    this.cachedUrl = undefined;
    this.cachedQuery = undefined;
    this.cachedHeaders = undefined;
  }

  /** Path and query string, without the origin. */
  public get url(): string {
    if (this.cachedUrl === undefined) {
      const absolute = this.webRequest.url;
      const separator = BunHttpRequest.authorityStart;
      const hostStart = absolute.indexOf(separator) + separator.length;
      const pathStart = absolute.indexOf(BunHttpRequest.pathStart, hostStart);

      this.cachedUrl = absolute.slice(pathStart);
    }

    return this.cachedUrl;
  }

  public get originalUrl(): string {
    return this.url;
  }

  public get query(): Record<string, string> {
    if (this.cachedQuery === undefined) {
      const url = this.url;
      const queryStart = url.indexOf(BunHttpRequest.queryStart);

      this.cachedQuery =
        queryStart === -1 ? {} : Object.fromEntries(new URLSearchParams(url.slice(queryStart + 1)));
    }

    return this.cachedQuery;
  }

  /** Header names in lower case. */
  public get headers(): RequestHeaders {
    this.cachedHeaders ??= this.webRequest.headers.toJSON();

    return this.cachedHeaders;
  }

  /** Host header without the port; brackets are kept for IPv6 hosts. */
  public get hostname(): string | undefined {
    const host = this.webRequest.headers.get(HttpHeader.host);

    if (host === null) return undefined;

    // An IPv6 host has colons inside its brackets; the port colon follows them
    const isIpv6Host = host.startsWith(BunHttpRequest.ipv6HostStart);
    const portSearchStart = isIpv6Host ? host.indexOf(BunHttpRequest.ipv6HostEnd) : 0;
    const portStart = host.indexOf(BunHttpRequest.portSeparator, portSearchStart);

    return portStart === -1 ? host : host.slice(0, portStart);
  }

  /** Address of the client socket; `undefined` once the response is sent. */
  public get ip(): string | undefined {
    return this.server.requestIP(this.webRequest)?.address;
  }
}
