import type { ClientAddressLookup, RequestHeaders } from '../types/request.ts';
import type { RouteParams } from '../types/route.ts';

/**
 * The request Nest handlers receive: the Web `Request` plus the fields Nest reads and writes.
 * `body` and `hosts` are public and writable because Nest assigns them.
 */
export class BunHttpRequest {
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
      const hostStart = absolute.indexOf('//') + 2;
      const pathStart = absolute.indexOf('/', hostStart);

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
      const queryStart = url.indexOf('?');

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
    const host = this.webRequest.headers.get('host');

    if (host === null) return undefined;

    // An IPv6 host has colons inside its brackets; the port colon follows them
    const portSearchStart = host.startsWith('[') ? host.indexOf(']') : 0;
    const portStart = host.indexOf(':', portSearchStart);

    return portStart === -1 ? host : host.slice(0, portStart);
  }

  /** Address of the client socket; `undefined` once the response is sent. */
  public get ip(): string | undefined {
    return this.server.requestIP(this.webRequest)?.address;
  }
}
