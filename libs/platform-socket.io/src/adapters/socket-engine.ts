import { HttpStatus, Logger } from '@nestjs/common';

import type { WebSocketData } from '@socket.io/bun-engine';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import { BodyReader, RequestBodyError } from '@nestjs-bun/platform/internal';

import { CorsRefusalError } from '../errors/cors-refusal.error.ts';
import type {
  EngineClient,
  EngineCompression,
  EngineRefusal,
  ReadCors,
  SocketData,
  UpgradeOptions,
} from '../types/engine.ts';
import { ClosingEngine } from './closing-engine.ts';
import { SocketFlow } from './socket-flow.ts';
import { CorsHeaders } from './utils/cors-headers.ts';
import type { EngineSettings } from './utils/engine-settings.ts';
import { VolatileWrites } from './utils/volatile-writes.ts';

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
  private static readonly foreignOrigin = 'ORIGIN';
  private static readonly failedMiddleware = 'MIDDLEWARE_FAILURE';
  private static readonly noHandshake = 'TRANSPORT_HANDSHAKE_ERROR';
  private static readonly mismatch = 'TRANSPORT_MISMATCH';
  private static readonly offer = '"upgrades":["websocket"]';
  private static readonly noOffer = '"upgrades":[]';

  private static readonly droppedClient =
    'A client was dropped, as more than "maxSendBufferSize" waited for it.';

  public readonly engine: ClosingEngine;

  private readonly logger = new Logger(SocketEngine.name);

  // The engine only knows Bun's own
  private readonly requests = new WeakMap<Request, BunHttpRequest>();

  // The ids of clients that have just come, for their cookie
  private readonly opened = new WeakMap<BunHttpRequest, string>();
  private isStopped = false;

  public constructor(private readonly settings: EngineSettings) {
    this.engine = new ClosingEngine(
      {
        ...settings.engine,
        allowRequest: (webRequest): Promise<void> => this.askApplication(webRequest),

        // The engine would name the origin "null", which some pages have
        editResponseHeaders: (headers, webRequest): void => {
          if (!webRequest.headers.has('origin')) headers.delete('access-control-allow-origin');
        },
      },
      (webRequest) => this.requests.get(webRequest),
    );

    // Before "socket.io" binds its own listener, which reads all of this
    this.engine.on('connection', (socket, webRequest): void => {
      const request = this.requests.get(webRequest);

      if (request !== undefined) this.opened.set(request, socket.id);

      // oxlint-disable-next-line no-underscore-dangle -- where "socket.io" looks for the query
      const { _query } = socket.request;

      Object.assign(socket, {
        protocol: SocketEngine.protocol,
        remoteAddress: request?.ip,
        request: Object.assign(request ?? {}, { _query }),

        // Until it has one, each "pong" a client makes up would start another timer
        pingTimeoutTimer: setTimeout(() => undefined, 0),
      });

      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- its types hide the transport
      const client = socket as unknown as EngineClient;

      VolatileWrites.dropFor(client);
      SocketFlow.guide(client);
    });
  }

  public get path(): string {
    return this.settings.path;
  }

  public get maxPayload(): number {
    return this.settings.maxPayload;
  }

  public get usesWebSocket(): boolean {
    return this.settings.transports.includes(SocketEngine.webSocket);
  }

  public get compression(): EngineCompression | null {
    return this.settings.compression;
  }

  /** Hands the engine a socket that does what it does not ask Bun for, nor tell of. */
  public open(socket: Bun.ServerWebSocket<SocketData>): void {
    const send = socket.send.bind(socket);
    let isDropped = false;

    socket.send = (data): number => {
      const isCompressed = this.isCompressed(data);
      const status = socket.data.flow?.send(send, data, isCompressed) ?? send(data, isCompressed);

      if (status === 0 && !isDropped && SocketEngine.measure(data) > 0) {
        isDropped = true;
        this.logger.warn(SocketEngine.droppedClient);
      }

      return status;
    };

    this.engine.onWebSocketOpen(socket);
    SocketFlow.watch(socket);

    Object.assign(socket.data.transport, {
      doClose: () => {
        this.engine.lastWrites.leave(socket);
      },
    });
  }

  private isCompressed(data: string | Bun.BufferSource | Blob): boolean {
    const { compression } = this;

    return compression !== null && SocketEngine.measure(data) >= compression.threshold;
  }

  private static measure(data: string | Bun.BufferSource | Blob): number {
    if (typeof data === 'string') return Buffer.byteLength(data);

    return data instanceof Blob ? data.size : data.byteLength;
  }

  /** Answers nobody from now on; the server closes its clients. */
  public stop(): void {
    this.isStopped = true;
  }

  // The application may also close the server itself
  private get isClosed(): boolean {
    return this.isStopped || this.engine.isClosed;
  }

  public async handle(
    request: BunHttpRequest,
    webRequest: Request,
    server: Bun.Server<unknown>,
  ): Promise<Response | undefined> {
    // Such as with a Host that is none, which any client can send
    if (!URL.canParse(webRequest.url)) {
      return new Response(null, { status: HttpStatus.BAD_REQUEST });
    }

    try {
      Object.assign(request, { _query: SocketEngine.readKnownQuery(webRequest) });

      const cors = await this.settings.readCors(request);

      return (
        (await this.refuse(request, webRequest, cors)) ??
        (await this.runMiddleware(request, webRequest, cors)) ??
        (await this.passWhole(request, webRequest, server, cors))
      );
    } catch (error) {
      // An answer like any other, which must not fill the log
      if (error instanceof CorsRefusalError) {
        if (error.isFailure) this.logger.error(error.cause);

        return this.refuseFor(request, SocketEngine.badRequest, {
          name: SocketEngine.failedMiddleware,
          error: error.cause,
        });
      }

      // Any client could fill the log by leaving in the middle of a request
      if (webRequest.signal.aborted) this.forget(webRequest);
      else this.logger.error(error);

      return new Response(null, { status: HttpStatus.INTERNAL_SERVER_ERROR });
    }
  }

  // The engine notices only one that leaves while it reads the request itself
  private forget(webRequest: Request): void {
    try {
      this.engine.loseClient(SocketEngine.readQuery(webRequest).get('sid'));
    } catch (error) {
      // Of a listener of the application
      this.logger.error(error);
    }
  }

  private async refuse(
    request: BunHttpRequest,
    webRequest: Request,
    { origins }: ReadCors,
  ): Promise<Response | null> {
    if (this.isClosed) return new Response(null, { status: HttpStatus.SERVICE_UNAVAILABLE });

    // CORS alone would only stop polling: browsers do not apply it to WebSocket
    if (!(await origins.allows(request))) {
      return this.refuseFor(
        request,
        SocketEngine.forbidden,
        { name: SocketEngine.foreignOrigin },
        HttpStatus.FORBIDDEN,
      );
    }

    return this.checkTransport(request, webRequest) ?? this.checkBody(request);
  }

  // Middleware skips a client that has an id, so it has to see the one the engine goes by
  private static readKnownQuery(webRequest: Request): Record<string, string> {
    const params = SocketEngine.readQuery(webRequest);
    const { sid: _last, ...query } = Object.fromEntries(params);
    const sid = params.get('sid');

    return sid ? { ...query, sid } : query;
  }

  private async runMiddleware(
    request: BunHttpRequest,
    webRequest: Request,
    cors: ReadCors,
  ): Promise<Response | null> {
    // The engine answers a preflight itself; browsers send no cookie with it
    const isPreflight = webRequest.method === 'OPTIONS' && cors.headers !== undefined;

    if (this.engine.middleware.isEmpty || isPreflight) return null;

    // Not the parser of the application, which may find another id
    request.query = SocketEngine.readKnownQuery(webRequest);

    const answer = await this.askMiddleware(request);

    if (answer !== null) CorsHeaders.addTo(answer.headers, request, cors.headers);

    return answer;
  }

  private async askMiddleware(request: BunHttpRequest): Promise<Response | null> {
    const { middleware } = this.engine;

    try {
      return await middleware.run(request);
    } catch (error) {
      this.logger.error(error);

      const refusal = this.refuseFor(request, SocketEngine.badRequest, {
        name: SocketEngine.failedMiddleware,
      });

      // Through the response, so that whoever waits for its end learns of it
      return request.res.headersSent ? refusal : middleware.finish(request, refusal);
    }
  }

  // Not request.query: a parser of the application may read it another way than the engine
  private static readQuery({ url }: Request): URLSearchParams {
    return new URL(url).searchParams;
  }

  private refuseFor(
    request: BunHttpRequest,
    reason: EngineRefusal,
    context: object,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
  ): Response {
    this.engine.announceRefusal(request, reason, context);

    return SocketEngine.answer(status, reason);
  }

  private checkTransport(request: BunHttpRequest, webRequest: Request): Response | null {
    const query = SocketEngine.readQuery(webRequest);
    const transport = query.get('transport') ?? undefined;

    if (!this.settings.transports.some((name) => name === transport)) {
      return this.refuseFor(request, SocketEngine.unknownTransport, { transport });
    }

    const name = this.findMismatch(webRequest, transport, Boolean(query.get('sid')));

    return name === null
      ? null
      : this.refuseFor(request, SocketEngine.badRequest, { name, transport });
  }

  // By the names of engine.io, which tell a WebSocket that asks for no upgrade apart
  private findMismatch(
    { headers }: Request,
    transport: string | undefined,
    isKnown: boolean,
  ): string | null {
    const upgrade = headers.get('upgrade')?.toLowerCase();
    const isUpgrade = upgrade === SocketEngine.webSocket;

    if (transport === SocketEngine.webSocket && !isUpgrade) return SocketEngine.noHandshake;

    const isRefused = isUpgrade && isKnown && !this.settings.allowsUpgrades;
    const isPolling = transport !== SocketEngine.webSocket;

    return isRefused || (isPolling && upgrade !== undefined) ? SocketEngine.mismatch : null;
  }

  // The engine reads a body to its end before it looks at the size
  private checkBody({ method, headers }: BunHttpRequest): Response | null {
    const length = Number(headers['content-length'] ?? 0);

    return method === 'POST' && length > this.settings.maxPayload
      ? SocketEngine.refuseBody()
      : null;
  }

  private static refuseBody(): Response {
    return new Response(null, { status: HttpStatus.PAYLOAD_TOO_LARGE });
  }

  // Sent in chunks, a body tells its size only at its end
  private async readChunks(webRequest: Request): Promise<Request | Response> {
    if (webRequest.method !== 'POST' || webRequest.headers.has('content-length')) return webRequest;

    // The engine refuses it without a look at the body, which a stranger could make last
    if (!this.engine.hasClient(SocketEngine.readQuery(webRequest).get('sid'))) return webRequest;

    try {
      const body = await BodyReader.read(webRequest, null, this.settings.maxPayload);

      return new Request(webRequest, { method: 'POST', body });
    } catch (error) {
      if (error instanceof RequestBodyError) return SocketEngine.refuseBody();

      throw error;
    }
  }

  private static answer(status: HttpStatus, body: object): Response {
    return Response.json(body, { status });
  }

  private async passWhole(
    request: BunHttpRequest,
    webRequest: Request,
    server: Bun.Server<unknown>,
    cors: ReadCors,
  ): Promise<Response | undefined> {
    const whole = await this.readChunks(webRequest);

    return whole instanceof Response ? whole : this.pass(request, whole, server, cors);
  }

  private async pass(
    request: BunHttpRequest,
    webRequest: Request,
    bunServer: Bun.Server<unknown>,
    cors: ReadCors,
  ): Promise<Response | undefined> {
    const isInitial = !SocketEngine.readQuery(webRequest).get('sid');
    const outcome = { isUpgraded: false };

    // All the engine takes of Bun's server
    const server = {
      upgrade: (upgraded: Request, { headers, data }: UpgradeOptions): boolean => {
        const socketData: SocketData = {
          ...data,
          engine: this,
          isProbed: false,
          flow: null,
        };

        this.engine.announceHeaders(headers, request, isInitial);

        if (!this.engine.middleware.isEmpty) this.engine.middleware.addTo(request, headers);

        outcome.isUpgraded = bunServer.upgrade(upgraded, { headers, data: socketData });

        request.isUpgraded = outcome.isUpgraded;

        return outcome.isUpgraded;
      },
    };

    this.requests.set(webRequest, request);

    // The engine reads it before anything can come in between, so each request gets its own
    Object.assign(this.engine.opts, { cors: cors.headers });

    const response = await this.engine.handleRequest(
      webRequest,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
      server as unknown as Bun.Server<WebSocketData>,
    );

    if (outcome.isUpgraded) return undefined;

    // Some old browsers take no 204, which the engine always gives
    const answer =
      webRequest.method === 'OPTIONS' && cors.preflightStatus !== undefined
        ? new Response(null, { status: cors.preflightStatus, headers: response.headers })
        : response;

    const isOffering = isInitial && answer.ok && !this.canUpgrade();

    return this.finish(
      request,
      isOffering ? await SocketEngine.dropUpgrades(answer) : await SocketEngine.tellSize(answer),
      isInitial,
    );
  }

  // The adapter gives a client more time for a large answer
  private static async tellSize(answer: Response): Promise<Response> {
    if (!answer.ok || answer.body === null) return answer;

    const { headers, status } = answer;
    const text = await answer.text();

    headers.set('content-length', String(Buffer.byteLength(text)));

    return new Response(text, { headers, status });
  }

  private canUpgrade(): boolean {
    const { allowsUpgrades, transports } = this.settings;

    return allowsUpgrades && transports.includes(SocketEngine.webSocket);
  }

  // The engine always offers WebSocket, and a client would try it in vain
  private static async dropUpgrades(answer: Response): Promise<Response> {
    const text = await answer.text();

    return new Response(text.replace(SocketEngine.offer, SocketEngine.noOffer), answer);
  }

  private async finish(
    request: BunHttpRequest,
    answer: Response,
    isInitial: boolean,
  ): Promise<Response> {
    const { middleware } = this.engine;
    const id = this.opened.get(request);

    // Only for polling, as with engine.io: that is what a load balancer has to keep together
    if (id !== undefined && !request.res.headersSent) this.addCookie(request, answer.headers, id);

    // As on Node, not for a preflight or a client that was refused
    if (answer.ok && request.method !== 'OPTIONS') {
      // They hold the id of a session and its messages
      answer.headers.set('cache-control', 'no-store');

      this.engine.announceHeaders(answer.headers, request, isInitial);
    }

    return middleware.isEmpty ? answer : middleware.finish(request, answer);
  }

  private addCookie({ res }: BunHttpRequest, headers: Headers, id: string): void {
    const { cookie } = this.settings;

    if (cookie === null) return;

    const restore = res.saveHeaders();

    res.cookie(cookie.name, id, cookie.options);

    for (const line of [res.getHeader('set-cookie') ?? []].flat().slice(-1)) {
      headers.append('set-cookie', line);
    }

    restore();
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

    // Off by "isProduction && check" too, which the types do not say
    if (!allowRequest) return null;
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
