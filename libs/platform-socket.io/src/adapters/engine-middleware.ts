import { Logger } from '@nestjs/common';

import type { BunHttpRequest, BunHttpResponse } from '@nestjs-bun/platform';

import type { EngineHandler } from '../types/engine.ts';

/**
 * What `server.engine.use()` adds: Express middleware for every request of a client, such as
 * `express-session`, whose session is then `socket.request.session`.
 */
export class EngineMiddleware {
  // Several values of them are a list, not a mistake
  private static readonly lists: ReadonlySet<string> = new Set(['set-cookie', 'vary']);
  private static readonly ok = 200;
  private static readonly logger = new Logger(EngineMiddleware.name);

  private readonly handlers: EngineHandler[] = [];

  public add(handler: EngineHandler): void {
    this.handlers.push(handler);
  }

  public get isEmpty(): boolean {
    return this.handlers.length === 0;
  }

  /** Null once each has called next(); otherwise the answer of the one that gave it. */
  public run(request: BunHttpRequest): Promise<Response | null> {
    return Promise.race([request.res.takeResult(), this.callAll(request)]);
  }

  private async callAll(request: BunHttpRequest): Promise<Response | null> {
    try {
      for (const handler of this.handlers) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other, as in Express
        await EngineMiddleware.call(handler, request);
      }
    } catch (error) {
      if (!request.res.headersSent) throw error;

      // Its answer has begun, so nobody waits for this error, and nobody else would end it
      EngineMiddleware.logger.error(error);
      request.res.end();

      return request.res.takeResult();
    }

    return null;
  }

  private static call(handler: EngineHandler, request: BunHttpRequest): Promise<void> {
    return new Promise((resolve, reject) => {
      const next = (error?: unknown): void => {
        if (error) reject(new Error('A middleware of the engine failed', { cause: error }));
        else resolve();
      };

      // An async one may fail before it calls back
      Promise.resolve(handler(request, request.res, next)).catch(reject);
    });
  }

  /** Sends an answer of the engine through the response, which middleware may have wrapped. */
  public async finish({ res }: BunHttpRequest, response: Response): Promise<Response> {
    const body = await response.text();

    if (!res.headersSent) {
      EngineMiddleware.addHeaders(res, response.headers);
      res.statusCode = response.status;
    }

    res.end(body);

    return res.takeResult();
  }

  /** Adds what middleware wants to send to the headers of a WebSocket handshake. */
  public addTo({ res }: BunHttpRequest, headers: Headers): void {
    // Some set a cookie only when the head is written; Bun writes that of a handshake itself
    if (!res.headersSent) res.writeHead(EngineMiddleware.ok);

    for (const name of res.getHeaderNames()) {
      if (!EngineMiddleware.lists.has(name)) headers.delete(name);

      for (const value of [res.getHeader(name) ?? []].flat()) headers.append(name, value);
    }
  }

  private static addHeaders(res: BunHttpResponse, headers: Headers): void {
    for (const [name, value] of headers) {
      if (EngineMiddleware.lists.has(name)) res.appendHeader(name, value);
      else res.setHeader(name, value);
    }
  }
}
