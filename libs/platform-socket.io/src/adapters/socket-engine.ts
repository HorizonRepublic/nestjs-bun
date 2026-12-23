import { HttpStatus, Logger } from '@nestjs/common';

import type { WebSocketData } from '@socket.io/bun-engine';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { SocketData } from '../types/engine.ts';
import { ClosingEngine } from './closing-engine.ts';
import type { EngineSettings } from './utils/engine-settings.ts';

/**
 * The transport of one Socket.IO server: polling and WebSocket on one path.
 *
 * Why: `@socket.io/bun-engine` leaves out some options and checks of `engine.io`, which are here.
 */
export class SocketEngine {
  // As engine.io numbers its errors, which clients can read
  private static readonly unknownTransport = { code: 0, message: 'Transport unknown' };
  private static readonly badRequest = { code: 3, message: 'Bad request' };
  private static readonly forbidden = { code: 4, message: 'Forbidden' };

  private static readonly protocol = 4;
  private static readonly webSocket = 'websocket';

  public readonly engine: ClosingEngine;

  private readonly logger = new Logger(SocketEngine.name);

  // The engine only knows Bun's own
  private readonly requests = new WeakMap<Request, BunHttpRequest>();
  private isClosed = false;

  public constructor(private readonly settings: EngineSettings) {
    this.engine = new ClosingEngine({
      ...settings.engine,
      allowRequest: (webRequest): Promise<void> => this.askApplication(webRequest),

      // The engine would name the origin "null", which some pages have
      editResponseHeaders: (headers, webRequest): void => {
        if (!webRequest.headers.has('origin')) headers.delete('access-control-allow-origin');
      },
    });

    // Before "socket.io" binds its own listener, which reads all of this
    this.engine.on('connection', (socket, webRequest): void => {
      const request = this.requests.get(webRequest);

      // oxlint-disable-next-line no-underscore-dangle -- where "socket.io" looks for the query
      const { _query } = socket.request;

      Object.assign(socket, {
        protocol: SocketEngine.protocol,
        remoteAddress: request?.ip,
        request: Object.assign(request ?? {}, { _query }),

        // Until it has one, each "pong" a client makes up would start another timer
        pingTimeoutTimer: setTimeout(() => undefined, 0),
      });
    });
  }

  public get path(): string {
    return this.settings.path;
  }

  public get maxPayload(): number {
    return this.settings.maxPayload;
  }

  /** Answers nobody from now on; the server closes its clients. */
  public stop(): void {
    this.isClosed = true;
  }

  public async handle(
    request: BunHttpRequest,
    webRequest: Request,
    server: Bun.Server<unknown>,
  ): Promise<Response | undefined> {
    try {
      return (
        (await this.refuse(request, webRequest)) ?? (await this.pass(request, webRequest, server))
      );
    } catch (error) {
      this.logger.error(error);

      return new Response(null, { status: HttpStatus.INTERNAL_SERVER_ERROR });
    }
  }

  private async refuse(request: BunHttpRequest, webRequest: Request): Promise<Response | null> {
    if (this.isClosed) return new Response(null, { status: HttpStatus.SERVICE_UNAVAILABLE });

    // CORS alone would only stop polling: browsers do not apply it to WebSocket
    if (!(await this.settings.origins.allows(request))) {
      return SocketEngine.answer(HttpStatus.FORBIDDEN, SocketEngine.forbidden);
    }

    return this.checkTransport(webRequest) ?? this.checkBody(request);
  }

  // Not request.query: a parser of the application may read it another way than the engine
  private static readQuery({ url }: Request): URLSearchParams {
    return new URL(url).searchParams;
  }

  private checkTransport(webRequest: Request): Response | null {
    const { transports, allowsUpgrades } = this.settings;
    const query = SocketEngine.readQuery(webRequest);
    const transport = query.get('transport');
    const upgrade = webRequest.headers.get('upgrade');
    const isWebSocket = upgrade?.toLowerCase() === SocketEngine.webSocket;
    const actual = isWebSocket ? SocketEngine.webSocket : 'polling';

    if (!transports.some((name) => name === transport)) {
      return SocketEngine.answer(HttpStatus.BAD_REQUEST, SocketEngine.unknownTransport);
    }

    const isMismatch = transport !== actual || (upgrade !== null && !isWebSocket);
    const isRefusedUpgrade = isWebSocket && Boolean(query.get('sid')) && !allowsUpgrades;

    return isMismatch || isRefusedUpgrade
      ? SocketEngine.answer(HttpStatus.BAD_REQUEST, SocketEngine.badRequest)
      : null;
  }

  // The engine reads a body to its end before it looks at the size
  private checkBody({ method, headers }: BunHttpRequest): Response | null {
    if (method !== 'POST') return null;

    const length = headers['content-length'];

    if (length === undefined) return new Response(null, { status: HttpStatus.LENGTH_REQUIRED });

    return Number(length) > this.settings.maxPayload
      ? new Response(null, { status: HttpStatus.PAYLOAD_TOO_LARGE })
      : null;
  }

  private static answer(status: HttpStatus, body: object): Response {
    return Response.json(body, { status });
  }

  private async pass(
    request: BunHttpRequest,
    webRequest: Request,
    bunServer: Bun.Server<unknown>,
  ): Promise<Response | undefined> {
    const outcome = { isUpgraded: false };

    // All the engine takes of Bun's server
    const server = {
      upgrade: (
        upgraded: Request,
        { headers, data }: { headers: Headers; data: WebSocketData },
      ): boolean => {
        const socketData: SocketData = { ...data, engine: this, isProbed: false };

        outcome.isUpgraded = bunServer.upgrade(upgraded, { headers, data: socketData });

        return outcome.isUpgraded;
      },
    };

    this.requests.set(webRequest, request);

    const response = await this.engine.handleRequest(
      webRequest,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
      server as unknown as Bun.Server<WebSocketData>,
    );

    if (outcome.isUpgraded) return undefined;

    const { preflightStatus } = this.settings;

    // Some old browsers take no 204, which the engine always gives
    return webRequest.method === 'OPTIONS' && preflightStatus !== undefined
      ? new Response(null, { status: preflightStatus, headers: response.headers })
      : response;
  }

  // The engine asks for every request, engine.io only for the one that opens a connection
  private async askApplication(webRequest: Request): Promise<void> {
    if (SocketEngine.readQuery(webRequest).get('sid')) return;

    const refusal = await this.findRefusal(webRequest);

    // It may have closed while the client was checked, and would not close this one
    if (refusal === null && !this.isClosed) return;

    // oxlint-disable-next-line typescript/only-throw-error -- the engine sends it to the client
    throw refusal ?? SocketEngine.forbidden.message;
  }

  private async findRefusal(webRequest: Request): Promise<string | null> {
    const { allowRequest } = this.settings;
    const request = this.requests.get(webRequest);

    if (allowRequest === undefined) return null;
    if (request === undefined) return SocketEngine.forbidden.message;

    try {
      return await SocketEngine.ask(allowRequest, request);
    } catch (error) {
      this.logger.error(error);

      return SocketEngine.forbidden.message;
    }
  }

  /** Null for a client that may connect. */
  private static ask(
    allowRequest: (...rest: never) => void,
    request: BunHttpRequest,
  ): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const answer = (message: string | null | undefined, isAllowed: boolean): void => {
        resolve(isAllowed ? null : (message ?? SocketEngine.forbidden.message));
      };

      // An async one may fail before it calls back
      Promise.resolve(Reflect.apply(allowRequest, undefined, [request, answer])).catch(reject);
    });
  }
}
