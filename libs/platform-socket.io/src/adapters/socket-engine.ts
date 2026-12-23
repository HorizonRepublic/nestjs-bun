import { HttpStatus, Logger } from '@nestjs/common';

import { Server as Engine } from '@socket.io/bun-engine';
import type { WebSocketData } from '@socket.io/bun-engine';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { SocketData } from '../types/engine.ts';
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

  public readonly engine: Engine;

  private readonly logger = new Logger(SocketEngine.name);

  // Those that open a connection, as the engine only knows Bun's own
  private readonly handshakes = new WeakMap<Request, BunHttpRequest>();
  private isClosed = false;

  public constructor(private readonly settings: EngineSettings) {
    this.engine = new Engine({
      ...settings.engine,
      allowRequest: (webRequest): Promise<void> => this.askApplication(webRequest),

      // The engine would name the origin "null", which some pages have
      editResponseHeaders: (headers, webRequest): void => {
        if (!webRequest.headers.has('origin')) headers.delete('access-control-allow-origin');
      },
    });

    // Before "socket.io" binds its own listener, which reads all of this
    this.engine.on('connection', (socket, webRequest): void => {
      const request = this.handshakes.get(webRequest);

      // oxlint-disable-next-line no-underscore-dangle -- where "socket.io" looks for the query
      const { _query } = socket.request;

      Object.assign(socket, {
        protocol: SocketEngine.protocol,
        remoteAddress: request?.ip,
        request: Object.assign(request ?? {}, { _query }),
      });
    });
  }

  public get path(): string {
    return this.settings.path;
  }

  public get maxPayload(): number {
    return this.settings.maxPayload;
  }

  /** New clients are refused from now on; the server closes the others. */
  public stop(): void {
    this.isClosed = true;
  }

  public async handle(
    request: BunHttpRequest,
    webRequest: Request,
    server: Bun.Server<unknown>,
  ): Promise<Response | undefined> {
    try {
      return (await this.refuse(request)) ?? (await this.pass(request, webRequest, server));
    } catch (error) {
      this.logger.error(error);

      return new Response(null, { status: HttpStatus.INTERNAL_SERVER_ERROR });
    }
  }

  private async refuse(request: BunHttpRequest): Promise<Response | null> {
    if (this.isClosed) return new Response(null, { status: HttpStatus.SERVICE_UNAVAILABLE });

    // CORS alone would only stop polling: browsers do not apply it to WebSocket
    if (!(await this.settings.origins.allows(request))) {
      return SocketEngine.answer(HttpStatus.FORBIDDEN, SocketEngine.forbidden);
    }

    return this.checkTransport(request) ?? this.checkBody(request);
  }

  private checkTransport({ headers, query }: BunHttpRequest): Response | null {
    const { transports, allowsUpgrades } = this.settings;
    const { upgrade } = headers;
    const isWebSocket = upgrade?.toLowerCase() === SocketEngine.webSocket;
    const actual = isWebSocket ? SocketEngine.webSocket : 'polling';

    if (!transports.some((name) => name === query['transport'])) {
      return SocketEngine.answer(HttpStatus.BAD_REQUEST, SocketEngine.unknownTransport);
    }

    const isMismatch = query['transport'] !== actual || (upgrade !== undefined && !isWebSocket);
    const isRefusedUpgrade = isWebSocket && query['sid'] !== undefined && !allowsUpgrades;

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
        const socketData: SocketData = { ...data, engine: this };

        outcome.isUpgraded = bunServer.upgrade(upgraded, { headers, data: socketData });

        return outcome.isUpgraded;
      },
    };

    if (request.query['sid'] === undefined) this.handshakes.set(webRequest, request);

    const response = await this.engine.handleRequest(
      webRequest,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
      server as unknown as Bun.Server<WebSocketData>,
    );

    return outcome.isUpgraded ? undefined : response;
  }

  // The engine asks for every request, engine.io only for the one that opens a connection
  private async askApplication(webRequest: Request): Promise<void> {
    const { allowRequest } = this.settings;
    const request = this.handshakes.get(webRequest);

    if (allowRequest === undefined || request === undefined) return;

    let refusal: string | null = null;

    try {
      refusal = await SocketEngine.ask(allowRequest, request);
    } catch (error) {
      this.logger.error(error);
      refusal = SocketEngine.forbidden.message;
    }

    // oxlint-disable-next-line typescript/only-throw-error -- the engine sends it to the client
    if (refusal !== null) throw refusal;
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
