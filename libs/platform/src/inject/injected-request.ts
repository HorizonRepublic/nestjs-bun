import { PassThrough, pipeline, Readable } from 'node:stream';

import { HttpHeader } from '../adapters/utils/http-header.ts';
import { MediaType } from '../adapters/utils/media-type.ts';
import { BodyReader } from '../body-parser/body-reader.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { InjectCookies, InjectOptions, InjectQuery, InjectUrl } from '../types/inject.ts';
import type { RequestServer } from '../types/request.ts';

/**
 * Turns the options of `inject()` into the `Request` that Bun.serve would hand over.
 *
 * Why: the adapter then runs the same code as for a real one.
 */
export abstract class InjectedRequest {
  private static readonly defaultMethod = 'GET';
  private static readonly defaultOrigin = 'http://localhost';
  private static readonly defaultPort = '80';
  private static readonly defaultAddress = '127.0.0.1';
  private static readonly pathStart = '/';
  private static readonly queryStart = '?';
  private static readonly ipv6Separator = ':';
  private static readonly chunked = 'chunked';

  private static readonly knownOptions: Readonly<Record<keyof InjectOptions, true>> = {
    url: true,
    path: true,
    method: true,
    query: true,
    headers: true,
    cookies: true,
    payload: true,
    body: true,
    authority: true,
    remoteAddress: true,
    autoStart: true,
  };

  /** Throws for an option that would otherwise do nothing, such as "simulate". */
  public static assertKnownOptions(options: InjectOptions): void {
    for (const name of Object.keys(options)) {
      if (Object.hasOwn(InjectedRequest.knownOptions, name)) continue;

      throw new UnsupportedFeatureError(`The inject() option "${name}"`);
    }
  }

  public static build(options: InjectOptions): Request {
    const url = InjectedRequest.buildUrl(options);
    const method = (options.method ?? InjectedRequest.defaultMethod).toUpperCase();
    const headers = InjectedRequest.buildHeaders(options, url);
    const body = InjectedRequest.buildBody(options.payload ?? options.body, headers);

    // As with Bun.serve, a GET has no body whatever was sent
    return new Request(url.href, {
      method,
      headers,
      ...(body === null || BodyReader.isForbidden(method) ? {} : { body }),
    });
  }

  /** The side of Bun.serve that a request asks about its client. */
  public static buildServer(options: InjectOptions): RequestServer {
    const address = options.remoteAddress ?? InjectedRequest.defaultAddress;
    const family = address.includes(InjectedRequest.ipv6Separator) ? 'IPv6' : 'IPv4';

    return {
      requestIP: () => ({ address, family, port: 0 }),
      timeout: () => undefined,
      protocol: 'http',
    };
  }

  private static buildUrl({ url: given, path, query }: InjectOptions): URL {
    const target = given ?? path ?? InjectedRequest.pathStart;

    const url =
      typeof target === 'string'
        ? InjectedRequest.parseUrl(target)
        : InjectedRequest.joinUrl(target);

    if (query !== undefined) InjectedRequest.addQuery(url, query);

    return url;
  }

  // Not relative to the origin: "//a" is a path here, not a host
  private static parseUrl(target: string): URL {
    const { defaultOrigin, pathStart } = InjectedRequest;

    return new URL(
      target.startsWith(pathStart) ? `${defaultOrigin}${target}` : target,
      defaultOrigin,
    );
  }

  private static joinUrl({ pathname, protocol, hostname, port, query }: InjectUrl): URL {
    const url = InjectedRequest.parseUrl(pathname);

    if (protocol !== undefined) url.protocol = protocol;
    if (hostname !== undefined) url.hostname = hostname;
    if (port !== undefined) url.port = String(port);
    if (query !== undefined) InjectedRequest.addQuery(url, query);

    return url;
  }

  private static addQuery(url: URL, query: InjectQuery): void {
    if (typeof query === 'string') {
      url.search = query.startsWith(InjectedRequest.queryStart) ? query.slice(1) : query;

      return;
    }

    for (const [name, value] of Object.entries(query)) {
      for (const item of [value].flat()) url.searchParams.append(name, String(item));
    }
  }

  private static buildHeaders(options: InjectOptions, url: URL): Headers {
    const headers = new Headers();

    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (value === undefined) continue;

      for (const item of [value].flat()) headers.append(name, String(item));
    }

    if (!headers.has(HttpHeader.host)) {
      const port = url.port || InjectedRequest.defaultPort;

      headers.set(HttpHeader.host, options.authority ?? `${url.hostname}:${port}`);
    }

    if (options.cookies !== undefined) InjectedRequest.addCookies(headers, options.cookies);

    return headers;
  }

  private static addCookies(headers: Headers, cookies: InjectCookies): void {
    const pairs: (readonly [string, string | { readonly value: string }])[] = Array.isArray(cookies)
      ? cookies.map(({ name, value }) => [name, value])
      : Object.entries(cookies);

    const lines = pairs.map(([name, value]) => {
      const text = typeof value === 'string' ? value : value.value;

      return `${name}=${encodeURIComponent(text)}`;
    });

    const sent = headers.get(HttpHeader.cookie);

    headers.set(HttpHeader.cookie, [...(sent === null ? [] : [sent]), ...lines].join('; '));
  }

  private static buildBody(payload: unknown, headers: Headers): Bun.BodyInit | null {
    if (payload === undefined || payload === null) return null;

    if (typeof payload === 'string' || payload instanceof Uint8Array) {
      return InjectedRequest.measure(payload, headers);
    }

    const unmeasured = InjectedRequest.readUnmeasured(payload);

    if (unmeasured !== null) {
      headers.set(HttpHeader.transferEncoding, InjectedRequest.chunked);

      return unmeasured;
    }

    if (!headers.has(HttpHeader.contentType)) headers.set(HttpHeader.contentType, MediaType.json);

    return InjectedRequest.measure(JSON.stringify(payload), headers);
  }

  // Request itself names the type of a form and of a Blob
  private static readUnmeasured(payload: unknown): Bun.BodyInit | null {
    const isNative =
      payload instanceof ReadableStream || payload instanceof FormData || payload instanceof Blob;

    if (isNative) return payload;

    return InjectedRequest.isPipe(payload) ? InjectedRequest.toWebStream(payload) : null;
  }

  private static measure(body: string | Uint8Array, headers: Headers): Bun.BodyInit {
    if (!headers.has(HttpHeader.contentLength)) {
      headers.set(HttpHeader.contentLength, String(Buffer.byteLength(body)));
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bun takes bytes of any buffer
    return body as Bun.BodyInit;
  }

  private static isPipe(payload: unknown): payload is NodeJS.ReadableStream {
    return typeof payload === 'object' && payload !== null && 'pipe' in payload;
  }

  // Text becomes bytes on the way, and the "form-data" package gives no Readable
  private static toWebStream(source: NodeJS.ReadableStream): Bun.BodyInit {
    const bytes = new PassThrough();

    // An error of the source ends the body with it
    pipeline(source, bytes, () => undefined);

    return Readable.toWeb(bytes);
  }
}
