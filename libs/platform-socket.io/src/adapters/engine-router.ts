import { AsyncLocalStorage } from 'node:async_hooks';

import { HttpStatus, Logger } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import { StalledClients } from '@nestjs-bun/platform/internal';
import type { GatewayHandler } from '@nestjs-bun/platform/internal';

import { GatewayConflictError } from '../errors/gateway-conflict.error.ts';
import type { SendLimits, SocketData } from '../types/engine.ts';
import { SocketEngine } from './socket-engine.ts';

/** The Socket.IO servers on one port: brings each request to the server of its path. */
export class EngineRouter implements GatewayHandler {
  private static readonly messageTooBig = 1009;
  private static readonly policyViolation = 1008;
  private static readonly probe = '2probe';

  private readonly logger = new Logger(EngineRouter.name);
  private readonly engines = new Map<string, SocketEngine>();

  // What any engine so far asks for: Bun takes it when it starts, and one may close and open again
  private largestPayload = 0;
  private hasCompression = false;

  private readonly stalled: StalledClients<Bun.ServerWebSocket<SocketData>>;

  public constructor(private readonly limits: SendLimits) {
    const { stalledBufferSize, stalledTimeout } = limits;

    this.stalled = new StalledClients(stalledBufferSize, stalledTimeout, (socket) => {
      this.logger.warn(
        `A client was dropped, as more than ${stalledBufferSize} bytes waited for it, and did not become less for ${stalledTimeout} ms.`,
      );

      socket.terminate();
    });
  }

  // One for all paths, as Bun has it; a smaller one is checked for each message
  public get maxPayload(): number {
    return this.largestPayload;
  }

  public get compresses(): boolean {
    return this.hasCompression;
  }

  public get websocket(): Bun.WebSocketHandler<SocketData> {
    const runAsStarted = AsyncLocalStorage.snapshot();

    return {
      maxPayloadLength: this.maxPayload,

      // The engine sends pings of its own
      idleTimeout: 0,
      sendPings: false,

      // Without the second, Bun would silently leave messages out
      backpressureLimit: this.limits.maxSendBufferSize,
      closeOnBackpressureLimit: true,
      perMessageDeflate: this.compresses,

      open: (socket): void => {
        // It may start a timer for all clients, and middleware may have entered a context
        runAsStarted(() => {
          this.stalled.add(socket);
        });

        socket.data.engine.open(socket);
      },
      message: (socket, message): void => {
        EngineRouter.receive(socket, message);
      },
      drain: (socket): void => {
        socket.data.flow?.settle();
      },
      pong: (socket, payload): void => {
        socket.data.engine.engine.lastWrites.hearPong(socket, payload);
      },
      close: (socket, code, reason): void => {
        this.stalled.remove(socket);
        socket.data.engine.engine.onWebSocketClose(socket, code, reason);
      },

      // A listener of the application failed; without this the process would end
      error: (error): void => {
        this.logger.error(error);
      },
    };
  }

  private static receive(socket: Bun.ServerWebSocket<SocketData>, message: string | Buffer): void {
    const { data } = socket;
    const isProbe = message === EngineRouter.probe;

    // The engine starts a timer for each and stops only the last one
    if (isProbe && data.isProbed) {
      socket.close(EngineRouter.policyViolation);

      return;
    }

    data.isProbed ||= isProbe;

    if (Buffer.byteLength(message) > data.engine.maxPayload) {
      socket.close(EngineRouter.messageTooBig);
    } else {
      data.engine.engine.onWebSocketMessage(socket, message);
    }
  }

  public add(engine: SocketEngine): void {
    // It would silently take the clients of the other, past its checks
    if (this.engines.has(engine.path)) {
      throw new GatewayConflictError(
        `Two Socket.IO servers on the path "${engine.path}"; use namespaces, or the same options.`,
      );
    }

    this.engines.set(engine.path, engine);
    this.largestPayload = Math.max(this.largestPayload, engine.maxPayload);
    this.hasCompression ||= engine.compression !== null;
  }

  public remove(engine: SocketEngine): void {
    if (this.engines.get(engine.path) === engine) this.engines.delete(engine.path);
  }

  public owns(data: unknown): boolean {
    return (
      typeof data === 'object' &&
      data !== null &&
      'engine' in data &&
      data.engine instanceof SocketEngine
    );
  }

  public serves(path: string): boolean {
    return this.engines.has(path);
  }

  public async handle(
    request: BunHttpRequest,
    webRequest: Request,
    server: Bun.Server<unknown>,
    path: string,
  ): Promise<Response | undefined> {
    return (
      this.engines.get(path)?.handle(request, webRequest, server) ??
      new Response(null, { status: HttpStatus.SERVICE_UNAVAILABLE })
    );
  }
}
