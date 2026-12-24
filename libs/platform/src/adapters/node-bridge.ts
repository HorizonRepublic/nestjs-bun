import { Readable } from 'node:stream';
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
import { HttpHeader } from './utils/http-header.ts';
import { HttpMethod } from './utils/http-method.ts';

/**
 * Lets a server of `node:http` hand its requests to the adapter.
 *
 * Why: wrappers for serverless platforms and tests take an application as such a function.
 */
export abstract class NodeBridge {
  private static readonly defaultHost = 'localhost';
  private static readonly originEnd = '://';
  private static readonly pathStart = '/';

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

    outgoing.once('close', () => {
      if (!outgoing.writableFinished) left.abort();
    });

    const path = NodeBridge.readPath(incoming.url ?? '');
    const request = path === null ? null : NodeBridge.buildRequest(incoming, left.signal);

    if (path === null || request === null) {
      NodeBridge.refuse(outgoing);

      return;
    }

    try {
      await NodeBridge.send(
        await dispatch(request, NodeBridge.buildServer(incoming), path),
        outgoing,
        request.method,
      );
    } catch {
      // The client has left, or half an answer must not look complete
      outgoing.destroy();
    }
  }

  // The path as sent; null for a target that names none
  private static readPath(target: string): string | null {
    const isPath = target.startsWith(NodeBridge.pathStart) || target.includes(NodeBridge.originEnd);

    if (!isPath) return null;

    const path = RequestTarget.parse(target).path;

    return path.startsWith(NodeBridge.pathStart) ? path : null;
  }

  // Null for what no Request can hold, such as TRACE or a Host that is none
  private static buildRequest(incoming: NodeIncoming, signal: AbortSignal): Request | null {
    const { method = HttpMethod.get, url: target = '' } = incoming;

    try {
      const headers = NodeBridge.readHeaders(incoming);
      const host = headers.get(HttpHeader.host) ?? NodeBridge.defaultHost;
      const url = `http://${host}${RequestTarget.parse(target).text}`;
      const hasBody = !BodyReader.isForbidden(method) && BodyReader.isAnnounced(headers);
      const body = hasBody ? NodeBridge.openBody(incoming) : null;

      return new Request(url, { method, headers, signal, body });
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

  private static openBody(incoming: NodeIncoming): ReadableStream<Uint8Array> {
    return Readable.toWeb(incoming);
  }

  private static buildServer({ socket }: NodeIncoming): RequestServer {
    const { remoteAddress: address, remotePort: port = 0, encrypted } = socket;

    return {
      requestIP: () =>
        address === undefined
          ? null
          : { address, port, family: address.includes(':') ? 'IPv6' : 'IPv4' },

      // The server that took the request has its own limits
      timeout: () => undefined,
      protocol: encrypted === true ? 'https' : 'http',
    };
  }

  private static async send(
    response: Response,
    outgoing: NodeOutgoing,
    method: string,
  ): Promise<void> {
    outgoing.statusCode = response.status;

    for (const [name, value] of response.headers) outgoing.setHeader(name, value);

    // Each on a line of its own
    const cookies = response.headers.getSetCookie();

    if (cookies.length > 0) outgoing.setHeader(HttpHeader.setCookie, cookies);

    if (response.body === null || method === HttpMethod.head) {
      await response.body?.cancel();
      outgoing.end();

      return;
    }

    await pipeline(response.body, outgoing);
  }

  private static refuse(outgoing: NodeOutgoing): void {
    outgoing.statusCode = HttpStatus.BAD_REQUEST;
    outgoing.end();
  }
}
