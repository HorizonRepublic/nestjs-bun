import { Server as Engine } from '@socket.io/bun-engine';
import type { ServerOptions } from '@socket.io/bun-engine';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import { UnsupportedGatewayOptionError } from '../errors/unsupported-gateway-option.error.ts';
import type { ClosingTransport, EngineHandler, EngineRefusal } from '../types/engine.ts';
import { EngineMiddleware } from './engine-middleware.ts';
import { LastWrites } from './last-writes.ts';

/** The engine of `@socket.io/bun-engine` that knows its clients and lets go of them at once. */
export class ClosingEngine extends Engine {
  /** @internal */
  public readonly middleware: EngineMiddleware = new EngineMiddleware();

  private static readonly refusalEvent = 'connection_error';
  private static readonly polling = 'polling';
  private static readonly lostClient = 'data request aborted';

  private readonly sockets = new Map<string, { readonly transport: ClosingTransport }>();

  /**
   * What its clients still have to get once it is closed.
   *
   * @internal
   */
  public lastWrites: LastWrites = new LastWrites(0);

  /**
   * No client may come any more: the application has closed the server.
   *
   * @internal
   */
  public get isClosed(): boolean {
    return this.wasClosed;
  }

  private wasClosed = false;

  /** The engine only knows the request of Bun, but listeners want that of the application. */
  public constructor(
    options: Partial<ServerOptions>,
    private readonly findRequest: (webRequest: Request) => BunHttpRequest | undefined,
  ) {
    super(options);

    this.on('connection', (socket): void => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- its types hide the transport
      this.sockets.set(socket.id, socket as unknown as { transport: ClosingTransport });

      socket.once('close', () => {
        this.sockets.delete(socket.id);
      });
    });
  }

  /**
   * Runs Express middleware for every request of a client, before `allowRequest`.
   *
   * @example
   * afterInit(server: Server) {
   *   server.engine.use(session({ secret, resave: false, saveUninitialized: false }));
   * }
   */
  public use(handler: EngineHandler): void {
    this.middleware.add(handler);
  }

  /** @internal */
  public hasClient(id: string | null): boolean {
    return id !== null && this.sockets.has(id);
  }

  /**
   * A client on polling has left within a message, which the engine has not got.
   *
   * @internal
   */
  public loseClient(id: string | null): void {
    const { transport } = Object(this.sockets.get(id ?? ''));

    // One that has moved on to WebSocket is still there
    if (transport?.name === ClosingEngine.polling) transport.onError(ClosingEngine.lostClient);
  }

  /**
   * Lets listeners of "initial_headers" and "headers" change the headers of an answer, as engine.io does.
   *
   * @internal
   */
  public announceHeaders(headers: Headers, request: BunHttpRequest, isInitial: boolean): void {
    for (const event of isInitial ? ['initial_headers', 'headers'] : ['headers']) {
      // oxlint-disable-next-line typescript/unbound-method -- the types know no such event
      const listeners: unknown[] = Reflect.apply(super.listeners, this, [event]);

      if (listeners.length === 0) continue;

      const all: Record<string, string | readonly string[]> = { ...headers.toJSON() };
      const before = Object.keys(all);

      // oxlint-disable-next-line typescript/unbound-method -- the types know no such event
      Reflect.apply(super.emit, this, [event, all, request]);

      for (const name of before) headers.delete(name);

      for (const [name, value] of Object.entries(all)) {
        headers.delete(name);
        for (const one of [value].flat()) headers.append(name, one);
      }
    }
  }

  /** @internal */
  public override emitReserved(event: string, ...args: readonly unknown[]): boolean {
    const [first, ...others] = args;

    const given =
      event === ClosingEngine.refusalEvent ? [this.describeRefusal(first), ...others] : args;

    // oxlint-disable-next-line typescript/unbound-method -- its types know only some of the events
    return Reflect.apply(super.emit, this, [event, ...given]);
  }

  private describeRefusal(refusal: unknown): object {
    const { req, ...rest }: { req?: unknown } = Object(refusal);

    return { ...rest, req: req instanceof Request ? (this.findRequest(req) ?? req) : req };
  }

  /**
   * Tells listeners of "connection_error" why a client was refused, as the engine does for its own checks.
   *
   * @internal
   */
  public announceRefusal(request: BunHttpRequest, reason: EngineRefusal, context: object): void {
    this.emitReserved(ClosingEngine.refusalEvent, { req: request, ...reason, context });
  }

  /** Not taken over in silence: the ids would stay as they are. */
  public set generateId(_create: unknown) {
    throw new UnsupportedGatewayOptionError(
      'engine.generateId',
      'the ids of the engine are random already',
    );
  }

  /** As engine.io has it, for metrics. */
  public get clientsCount(): number {
    return this.sockets.size;
  }

  public override close(): void {
    this.wasClosed = true;

    for (const { transport } of this.sockets.values()) this.lastWrites.hold(transport);

    super.close();
    this.lastWrites.begin();

    // The rest waits for a poll that cannot come any more, and would keep the process alive
    // oxlint-disable-next-line typescript/unbound-method -- applied to the socket, whose own is protected
    for (const socket of this.sockets.values()) Reflect.apply(super.emit, socket, ['drain']);
  }
}
