import { AsyncLocalStorage } from 'node:async_hooks';
import { pipeline } from 'node:stream/promises';

import { HttpStatus } from '@nestjs/common';

import { BodyReader } from '../body-parser/body-reader.ts';
import { RequestTarget } from '../router/request-target.ts';
import type {
  NodeDispatch,
  NodeIncoming,
  NodeListener,
  NodeOutgoing,
} from '../types/node-listener.ts';
import type { RequestServer } from '../types/request.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import { HttpHeader } from './utils/http-header.ts';
import { HttpMethod } from './utils/http-method.ts';

/**
 * Lets a server of `node:http` hand its requests to the adapter.
 *
 * Why: wrappers for serverless platforms and tests take an application as such a function.
 */
export abstract class NodeBridge {
  private static readonly invalidTrailer = 'ERR_HTTP_TRAILER_INVALID';

  private static readonly defaultHost = 'localhost';
  private static readonly pathStart = '/';
  private static readonly absoluteTarget = /^https?:\/\/[^/?#]+(.*)$/i;

  // Anything else would change how the URL is read
  private static readonly host = /^[\w.:[\]-]+$/;

  // The other server frames the answer itself: a wrong length would run into the next one
  private static readonly framing: ReadonlySet<string> = new Set([
    HttpHeader.contentLength,
    HttpHeader.transferEncoding,
  ]);

  // Ours too, but on Node what the server in front has set hides them. Not "params",
  // which routes write
  private static readonly sharedNames: ReadonlySet<string> = new Set([
    'body',
    'hostname',
    'ip',
    'ips',
    'originalUrl',
    'path',
    'protocol',
    'query',
    'rawBody',
    'secure',
  ]);

  // What every message of Node has
  private static readonly messageNames: ReadonlySet<string> = new Set([
    '_closed',
    '_consuming',
    '_dumped',
    '_events',
    '_eventsCount',
    '_maxListeners',
    '_readableState',
    'aborted',
    'httpVersionMajor',
    'httpVersionMinor',
    'joinDuplicateHeaders',
    'statusCode',
    'statusMessage',
  ]);

  public static createListener(dispatch: NodeDispatch): NodeListener {
    return (incoming, outgoing) => {
      void NodeBridge.answer(incoming, outgoing, dispatch);
    };
  }

  private static async answer(
    incoming: NodeIncoming,
    outgoing: NodeOutgoing,
    dispatch: NodeDispatch,
  ): Promise<void> {
    const left = new AbortController();
    const parts: AsyncIterator<Uint8Array> = incoming[Symbol.asyncIterator]();

    outgoing.once('close', () => {
      if (!outgoing.writableFinished) left.abort();
    });

    const target = NodeBridge.readTarget(incoming.url ?? '');
    const request = NodeBridge.buildRequest(incoming, target, parts, left.signal);
    const { promise: whenRead, resolve } = Promise.withResolvers<boolean>();

    try {
      const response =
        request === null
          ? new Response(null, { status: HttpStatus.BAD_REQUEST })
          : await dispatch(
              request,
              NodeBridge.buildServer(incoming, whenRead),
              RequestTarget.cutQuery(target),
              (ours) => {
                NodeBridge.handOver(incoming, ours);
              },
            );

      await NodeBridge.send(response, outgoing, incoming.method);
      resolve(true);

      // Left unread, a body would hold back the next request of the connection
      await NodeBridge.drain(parts);
    } catch {
      // The client has left, or half an answer must not look complete
      outgoing.destroy();
    } finally {
      resolve(false);
    }
  }

  /** What the server in front has set on its request, such as a parsed body or a user, is on ours too. */
  private static handOver(incoming: NodeIncoming, request: BunHttpRequest): void {
    if (incoming.readableEnded) request.markRead();

    request.baseUrl = NodeBridge.readText(incoming, 'baseUrl') ?? '';

    for (const name of Object.getOwnPropertyNames(incoming)) {
      if (NodeBridge.isGiven(name, request)) NodeBridge.share(incoming, name, request);
    }

    // Of another BunAdapter it is no property of the request itself
    if (NodeBridge.readText(incoming, 'originalUrl') !== undefined) {
      NodeBridge.share(incoming, 'originalUrl', request);
    }
  }

  private static isGiven(name: string, request: BunHttpRequest): boolean {
    return (
      NodeBridge.sharedNames.has(name) || !(name in request || NodeBridge.messageNames.has(name))
    );
  }

  private static readText(incoming: NodeIncoming, name: string): string | undefined {
    const text: unknown = Reflect.get(incoming, name);

    return typeof text === 'string' ? text : undefined;
  }

  // Wrappers for serverless platforms set the bytes, and leave them to a parser as a stream too
  private static findUnread(incoming: NodeIncoming): Uint8Array | undefined {
    // Not the value of a getter, which some platforms parse the body in
    const body: unknown = Object.getOwnPropertyDescriptor(incoming, 'body')?.value;

    return body instanceof Uint8Array && !incoming.readableEnded ? body : undefined;
  }

  // One property for both: either side may replace it, or work it out only when it is asked for
  private static share(incoming: NodeIncoming, name: string, request: BunHttpRequest): void {
    Object.defineProperty(request, name, {
      configurable: true,
      enumerable: true,
      get: (): unknown => Reflect.get(incoming, name),
      set: (value: unknown): void => {
        Object.assign(incoming, { [name]: value });
      },
    });
  }

  private static async drain(parts: AsyncIterator<Uint8Array>): Promise<void> {
    // oxlint-disable-next-line no-await-in-loop -- one part after the other, none is kept
    while ((await parts.next()).done !== true);
  }

  /** Path and query as sent; empty for a target that names no path. */
  private static readTarget(target: string): string {
    if (target.startsWith(NodeBridge.pathStart)) return target;

    // Absolute, as for a proxy: the path begins after the host, or a query at once
    const path = NodeBridge.absoluteTarget.exec(target)?.[1];

    if (path === undefined) return '';

    return path.startsWith(NodeBridge.pathStart) ? path : `${NodeBridge.pathStart}${path}`;
  }

  // Null for what no Request can hold, such as TRACE, or without a path
  private static buildRequest(
    incoming: NodeIncoming,
    target: string,
    parts: AsyncIterator<Uint8Array>,
    signal: AbortSignal,
  ): Request | null {
    const { method = HttpMethod.get } = incoming;

    try {
      const headers = NodeBridge.readHeaders(incoming);
      const sentHost = headers.get(HttpHeader.host) ?? '';
      const host = sentHost === '' ? NodeBridge.defaultHost : sentHost;
      const hasBody = !BodyReader.isForbidden(method) && BodyReader.isAnnounced(headers);

      if (target === '' || !NodeBridge.host.test(host)) return null;

      return new Request(`http://${host}${target}`, {
        method,
        headers,
        signal,
        body: hasBody ? NodeBridge.openBody(parts) : null,
      });
    } catch {
      return null;
    }
  }

  // As Node joined them: one Host, all cookies in one line
  private static readHeaders({ headers: given }: NodeIncoming): Headers {
    const headers = new Headers();

    for (const [name, value] of Object.entries(given)) {
      for (const line of [value ?? []].flat()) headers.append(name, line);
    }

    return headers;
  }

  // Read only once somebody asks for it
  private static openBody(parts: AsyncIterator<Uint8Array>): ReadableStream<Uint8Array> {
    return new ReadableStream(
      {
        pull: async (controller): Promise<void> => {
          const { done, value } = await parts.next();

          if (done === true) controller.close();
          else controller.enqueue(value);
        },
      },
      { highWaterMark: 0 },
    );
  }

  private static buildServer(incoming: NodeIncoming, whenRead: Promise<boolean>): RequestServer {
    const { remoteAddress: address, remotePort: port = 0, encrypted } = incoming.socket;

    return {
      requestIP: () =>
        address === undefined
          ? null
          : { address, port, family: address.includes(':') ? 'IPv6' : 'IPv4' },

      // The server that took the request has its own limits
      timeout: () => undefined,
      protocol: encrypted === true ? 'https' : 'http',
      whenRead,
      unreadBody: NodeBridge.findUnread(incoming),
      frontUrl: NodeBridge.readText(incoming, 'originalUrl'),
      frontBase: NodeBridge.readText(incoming, 'baseUrl'),
      runAsArrived: AsyncLocalStorage.snapshot(),
    };
  }

  // Wrappers for serverless platforms give the response a plain object for its request. The pipeline takes
  // its listeners off it at the end, where an error would end the process
  private static completeRequest(outgoing: NodeOutgoing): void {
    const request: unknown = Reflect.get(outgoing, 'req');

    if (typeof request !== 'object' || request === null) return;
    if (typeof Reflect.get(request, 'removeListener') === 'function') return;

    Reflect.defineProperty(request, 'removeListener', {
      value: () => request,
      configurable: true,
    });
  }

  // An error here would end the process
  private static flush(outgoing: NodeOutgoing): void {
    try {
      if (!outgoing.headersSent) outgoing.flushHeaders?.();
    } catch (error) {
      // With the first part Node leaves out a trailer that a client of HTTP/1.0 cannot take
      const code = error instanceof Error && 'code' in error ? error.code : undefined;

      if (code !== NodeBridge.invalidTrailer) {
        outgoing.destroy(error instanceof Error ? error : undefined);
      }
    }
  }

  private static async send(
    response: Response,
    outgoing: NodeOutgoing,
    method: string | undefined,
  ): Promise<void> {
    const isHead = method === HttpMethod.head;

    outgoing.statusCode = response.status;

    for (const [name, value] of response.headers) {
      if (isHead || !NodeBridge.framing.has(name)) outgoing.setHeader(name, value);
    }

    // Each on a line of its own
    const cookies = response.headers.getSetCookie();

    if (cookies.length > 0) outgoing.setHeader(HttpHeader.setCookie, cookies);

    if (response.body === null || isHead) {
      await response.body?.cancel();
      outgoing.end();
    } else {
      // Its head would wait for the first part, and an event stream may have none for long
      const flushing = setImmediate(() => {
        NodeBridge.flush(outgoing);
      });

      NodeBridge.completeRequest(outgoing);

      try {
        await pipeline(response.body, outgoing);
      } finally {
        clearImmediate(flushing);
      }
    }
  }
}
