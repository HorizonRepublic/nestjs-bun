import { PassThrough, pipeline, Readable } from 'node:stream';

import { HttpHeader } from '../adapters/utils/http-header.ts';
import { MediaType } from '../adapters/utils/media-type.ts';
import { Reply } from '../adapters/utils/reply.ts';
import { BodyReader } from '../body-parser/body-reader.ts';
import { StreamClosedError } from '../errors/stream-closed.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type {
  InjectCookies,
  InjectOptions,
  InjectQuery,
  InjectUrl,
  InjectCookie,
} from '../types/inject.ts';
import type { RequestServer } from '../types/request.ts';

/**
 * Turns the options of `inject()` into the `Request` that Bun.serve would hand over.
 *
 * Why: the adapter then runs the same code as for a real one.
 */
export abstract class InjectedRequest {
  // Of payloads, by their stream
  private static readonly failures = new WeakMap<object, Error>();

  private static readonly defaultMethod = 'GET';
  private static readonly defaultOrigin = 'http://localhost';
  private static readonly https = 'https:';
  private static readonly httpPort = '80';
  private static readonly httpsPort = '443';
  private static readonly defaultAddress = '127.0.0.1';
  private static readonly pathStart = '/';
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

    const payload = InjectedRequest.pickPayload(options);

    // One that is not sent may fail too, which nobody else would hear
    if (Reply.isPipe(payload)) payload.on('error', () => undefined);

    // As with Bun.serve, a GET has no body; asked first, or a stream would stay open
    const body = BodyReader.isForbidden(method)
      ? null
      : InjectedRequest.buildBody(payload, headers);

    return new Request(url.href, {
      method,
      headers,
      ...(body === null ? {} : { body }),
    });
  }

  // An empty text is none, as for light-my-request
  private static pickPayload({ payload, body }: InjectOptions): unknown {
    return payload === '' ? body : (payload ?? body);
  }

  /** The error of a payload that has failed by itself, such as a file that is missing. */
  public static findFailure(options: InjectOptions): Error | undefined {
    const source = InjectedRequest.pickPayload(options);

    return Reply.isPipe(source) ? InjectedRequest.failures.get(source) : undefined;
  }

  /** The side of Bun.serve that a request asks about its client. */
  public static buildServer(options: InjectOptions, whenRead: Promise<boolean>): RequestServer {
    const address = options.remoteAddress ?? InjectedRequest.defaultAddress;
    const family = address.includes(InjectedRequest.ipv6Separator) ? 'IPv6' : 'IPv4';

    return {
      requestIP: () => ({ address, family, port: 0 }),
      timeout: () => undefined,
      protocol: 'http',
      whenRead,
    };
  }

  private static buildUrl({ url: given, path, query }: InjectOptions): URL {
    const target = given ?? path ?? InjectedRequest.pathStart;

    const url =
      typeof target === 'string'
        ? InjectedRequest.parseUrl(target)
        : InjectedRequest.joinUrl(target);

    if (query !== undefined) InjectedRequest.addQuery(url, query);

    // No client sends it
    url.hash = '';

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

  private static joinUrl({ pathname, protocol, hostname, port, search, query }: InjectUrl): URL {
    const url = InjectedRequest.parseUrl(pathname);

    if (protocol !== undefined) url.protocol = protocol;
    if (hostname !== undefined) url.hostname = hostname;
    if (port !== undefined) url.port = String(port);
    if (search !== undefined) url.search = search;
    if (query !== undefined) InjectedRequest.addQuery(url, query);

    return url;
  }

  // A name given here replaces the one of the URL, in its place
  private static addQuery(url: URL, query: InjectQuery): void {
    const given = typeof query === 'string' ? new URLSearchParams(query) : null;

    const groups =
      given === null
        ? Object.entries(query).map(([name, value]) => [name, [value].flat()] as const)
        : [...new Set(given.keys())].map((name) => [name, given.getAll(name)] as const);

    for (const [name, [first, ...others]] of groups) {
      if (first === undefined) url.searchParams.delete(name);
      else url.searchParams.set(name, String(first));

      for (const value of others) url.searchParams.append(name, String(value));
    }
  }

  private static buildHeaders(options: InjectOptions, url: URL): Headers {
    const headers = new Headers();

    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (value === undefined) continue;

      for (const item of [value].flat()) headers.append(name, String(item));
    }

    if (!headers.has(HttpHeader.host)) {
      headers.set(HttpHeader.host, options.authority ?? InjectedRequest.nameHost(url));
    }

    if (options.cookies !== undefined) {
      InjectedRequest.addCookies(headers, options.cookies, url.pathname);
    }

    return headers;
  }

  private static nameHost({ hostname, port, protocol }: URL): string {
    const { https, httpPort, httpsPort } = InjectedRequest;

    return `${hostname}:${port || (protocol === https ? httpsPort : httpPort)}`;
  }

  private static addCookies(headers: Headers, cookies: InjectCookies, pathname: string): void {
    const list: readonly InjectCookie[] = Array.isArray(cookies)
      ? cookies
      : Object.entries(cookies).map(([name, cookie]) =>
          typeof cookie === 'object'
            ? { name, value: cookie.value, path: cookie.path }
            : { name, value: cookie },
        );

    const lines = list
      .filter(({ path = InjectedRequest.pathStart }) => InjectedRequest.isBelow(pathname, path))
      .map(({ name, value }) => `${name}=${encodeURIComponent(value)}`);

    const sent = headers.get(HttpHeader.cookie);

    headers.set(HttpHeader.cookie, [...(sent === null ? [] : [sent]), ...lines].join('; '));
  }

  private static isBelow(pathname: string, folder: string): boolean {
    const { pathStart } = InjectedRequest;

    return (
      pathname === folder ||
      pathname.startsWith(folder.endsWith(pathStart) ? folder : `${folder}${pathStart}`)
    );
  }

  private static buildBody(payload: unknown, headers: Headers): Bun.BodyInit | null {
    if (payload === undefined || payload === null || payload === '') return null;

    if (typeof payload === 'string') return InjectedRequest.measure(payload, headers);

    if (payload instanceof ArrayBuffer) {
      return InjectedRequest.measure(new Uint8Array(payload), headers);
    }

    if (ArrayBuffer.isView(payload)) {
      const { buffer, byteOffset, byteLength } = payload;

      return InjectedRequest.measure(new Uint8Array(buffer, byteOffset, byteLength), headers);
    }

    const unmeasured = InjectedRequest.readUnmeasured(payload);

    if (unmeasured !== null) {
      // Only Request knows the boundary of a form
      if (payload instanceof FormData) headers.delete(HttpHeader.contentType);

      headers.set(HttpHeader.transferEncoding, InjectedRequest.chunked);

      return unmeasured;
    }

    if (!headers.has(HttpHeader.contentType)) headers.set(HttpHeader.contentType, MediaType.json);

    return InjectedRequest.measure(JSON.stringify(payload), headers);
  }

  private static readUnmeasured(payload: unknown): Bun.BodyInit | null {
    const isNative =
      payload instanceof ReadableStream || payload instanceof FormData || payload instanceof Blob;

    if (isNative) return payload;

    return Reply.isPipe(payload) ? InjectedRequest.toWebStream(payload) : null;
  }

  private static measure(body: string | Uint8Array, headers: Headers): Bun.BodyInit {
    if (!headers.has(HttpHeader.contentLength)) {
      headers.set(HttpHeader.contentLength, String(Buffer.byteLength(body)));
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bun takes bytes of any buffer
    return body as Bun.BodyInit;
  }

  // Such as of the "readable-stream" package, which may also close without an end
  private static pipeForeign(source: NodeJS.ReadableStream, bytes: PassThrough): void {
    const stop = (): void => {
      if (!bytes.writableEnded) bytes.destroy(new StreamClosedError());
    };

    source.once('close', stop);
    source.pipe(bytes);

    // One that was closed before tells it no more; pipe() ends a read one until then
    if (Reflect.get(source, 'destroyed') === true) setImmediate(stop);
  }

  // Text becomes bytes on the way, and the "form-data" package gives no Readable
  private static toWebStream(source: NodeJS.ReadableStream): Bun.BodyInit {
    const bytes = new PassThrough();

    // One that has failed before, as by a signal, tells it no more
    const earlier: unknown = Reflect.get(source, 'errored');

    if (earlier instanceof Error) InjectedRequest.failures.set(source, earlier);

    source.once('error', (error: Error) => {
      // Else it was stopped, as the application has refused the body
      if (!bytes.destroyed) InjectedRequest.failures.set(source, error);

      // It ends the body with it
      bytes.destroy(error);
    });

    // A form of "form-data" may end within pipe(), which pipeline() would not notice
    if (source instanceof Readable) pipeline(source, bytes, () => undefined);
    else InjectedRequest.pipeForeign(source, bytes);

    return Readable.toWeb(bytes);
  }
}
