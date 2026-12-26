import { AsyncLocalStorage } from 'node:async_hooks';
import type { EventEmitter } from 'node:events';

import { HttpStatus, Logger } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import { StalledClients } from '@nestjs-bun/platform/internal';
import type { GatewayHandler, OriginPolicy } from '@nestjs-bun/platform/internal';

import { GatewayConflictError } from '../errors/gateway-conflict.error.ts';
import { SocketClosedError } from '../errors/socket-closed.error.ts';
import type { WsMessage } from '../types/message.ts';
import type { BunSocket, SocketData } from '../types/socket.ts';
import { BacklogWatch } from './backlog-watch.ts';
import { BunWsClient } from './bun-ws-client.ts';
import { BunWsServer } from './bun-ws-server.ts';
import { Handshake } from './handshake.ts';
import { MessageQueue } from './message-queue.ts';
import { Outbox } from './outbox.ts';
import { UpgradeSocket } from './upgrade-socket.ts';
import type { WsLimits } from './utils/ws-limits.ts';

/** The gateways on one port: brings each client to the server of its path. */
export class UpgradeRouter implements GatewayHandler {
  private static readonly messageTooBig = 1009;
  private static readonly protocolHeader = 'Sec-WebSocket-Protocol';
  private static readonly upgradeHeader = 'upgrade';
  private static readonly webSocket = 'websocket';

  private readonly logger = new Logger(UpgradeRouter.name);
  private readonly servers = new Map<string, BunWsServer>();

  private readonly stalled: StalledClients<BunSocket>;
  private readonly watch = new BacklogWatch();
  private upgrades: EventEmitter | null = null;

  public constructor(
    private readonly limits: WsLimits,
    private readonly origins: OriginPolicy,
  ) {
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
    const sizes = this.servers
      .values()
      .map(({ maxPayload }) => maxPayload)
      .toArray();

    // A server that listens for "upgrade" takes no more than the adapter does
    if (this.upgrades !== null || sizes.length === 0) sizes.push(this.limits.maxPayload);

    return Math.max(...sizes);
  }

  public get websocket(): Bun.WebSocketHandler<SocketData> {
    const runAsStarted = AsyncLocalStorage.snapshot();

    return {
      maxPayloadLength: this.maxPayload,
      idleTimeout: this.limits.idleSeconds,
      perMessageDeflate: this.limits.isCompressed,

      // Without the second, Bun would silently leave messages out
      backpressureLimit: this.limits.maxSendBufferSize,
      closeOnBackpressureLimit: true,

      open: (socket): void => {
        // It may start a timer for all clients
        runAsStarted(() => {
          this.stalled.add(socket);
        });

        this.open(socket);
      },
      message: (socket, message): void => {
        UpgradeRouter.receive(socket, message);
      },
      drain: ({ data }): void => {
        if (data.client === null) return;

        BunWsClient.settle(data.client);
        BunWsClient.readQueue(data.client).catchUp();
      },
      close: (socket, code, reason): void => {
        this.stalled.remove(socket);

        // Within the call that closes, which may be that of another client's handler
        runAsStarted(() => {
          this.forget(socket.data, code, reason);
        });
      },
      ping: ({ data }, payload): void => {
        data.client?.emit(BunWsClient.events.ping, payload);
      },
      pong: ({ data }, payload): void => {
        // The application has not sent the ping of the goodbye
        if (data.client === null || BunWsClient.readQueue(data.client).hearPong(payload)) return;

        data.client.emit(BunWsClient.events.pong, payload);
      },

      // A listener of the application failed; without this the process would end
      error: (error): void => {
        this.logger.error(error);
      },
    };
  }

  public add(server: BunWsServer): void {
    // It would silently take the clients of the other, past its checks
    if (this.servers.get(server.path)?.isAccepting()) {
      throw new GatewayConflictError(`Two servers of gateways on the path "${server.path}".`);
    }

    this.servers.set(server.path, server);
  }

  // A plain request to the same path is for a route
  public serves(path: string, { headers }: Request): boolean {
    return (
      (this.upgrades !== null || this.servers.has(path)) &&
      headers.get(UpgradeRouter.upgradeHeader)?.toLowerCase() === UpgradeRouter.webSocket
    );
  }

  public owns(data: unknown): boolean {
    return (
      typeof data === 'object' &&
      data !== null &&
      'server' in data &&
      data.server instanceof BunWsServer
    );
  }

  public listenForUpgrades(server: EventEmitter): void {
    this.upgrades = server;
  }

  public async handle(
    request: BunHttpRequest,
    webRequest: Request,
    bunServer: Bun.Server<unknown>,
    path: string,
  ): Promise<Response | undefined> {
    const gateway = this.servers.get(path) ?? null;
    const subscriptions = this.askListeners(request);

    // The gateway would take the clients of the other, which then wait for ever
    if (gateway !== null && subscriptions !== null) {
      this.logger.error(
        new GatewayConflictError(`A gateway and subscriptions on the path "${path}".`),
      );

      return Handshake.answer({ status: HttpStatus.INTERNAL_SERVER_ERROR });
    }

    const server = gateway ?? subscriptions;

    if (server === null) return Handshake.answer({ status: HttpStatus.NOT_FOUND });

    const { refusal, runInScope } = await server.handshake.judge(request, this.origins);

    if (refusal !== null) return Handshake.answer(refusal);

    // Whatever a callback of the application sets is there in the next, up to handleConnection()
    return runInScope(() => UpgradeRouter.upgrade(server, request, webRequest, bunServer));
  }

  private static upgrade(
    server: BunWsServer,
    request: BunHttpRequest,
    webRequest: Request,
    bunServer: Bun.Server<unknown>,
  ): Response | undefined {
    // It may have closed while the client was checked
    if (!server.isAccepting()) return Handshake.answer({ status: HttpStatus.SERVICE_UNAVAILABLE });

    const protocol = server.handshake.pickProtocol(request);

    if (protocol === null) return Handshake.answer({ status: HttpStatus.BAD_REQUEST });

    const data: SocketData = { server, request, protocol, client: null };

    server.attach(bunServer);

    const headers = server.buildHeaders(request, { [UpgradeRouter.protocolHeader]: protocol });

    // Bun opens the client within the call
    return bunServer.upgrade(webRequest, { data, headers })
      ? undefined
      : Handshake.answer({ status: HttpStatus.BAD_REQUEST });
  }

  // As Node does for a request without a server of its own
  private askListeners(request: BunHttpRequest): BunWsServer | null {
    if (this.upgrades === null) return null;

    const socket = new UpgradeSocket();

    this.upgrades.emit(UpgradeRouter.upgradeHeader, request, socket, Buffer.alloc(0));

    const server = socket.settle();

    server?.capPayload(this.limits.maxPayload);

    return server;
  }

  private open(socket: BunSocket): void {
    const { data } = socket;
    const { server, request, protocol } = data;

    data.request = null;

    const outbox = new Outbox(socket, this.watch);
    const queue = new MessageQueue(socket, this.limits, outbox);
    const client = new BunWsClient(socket, server.topicPrefix, outbox, queue, protocol);

    data.client = client;
    socket.subscribe(server.everyoneTopic);

    try {
      if (request !== null) {
        // Now, as a gateway may close the client at once
        request.isUpgraded = true;
        server.connect(client, request);
      }
    } catch (error) {
      this.logger.error(error);
      client.terminate();
    }
  }

  private forget({ server, client }: SocketData, code: number, reason: string): void {
    if (client === null) return;

    server.disconnect(client);
    BunWsClient.readQueue(client).abandon();
    BunWsClient.settle(client, new SocketClosedError());

    // Later, as with "ws": whoever closes a client may wait for its "close" only after that
    process.nextTick(() => {
      this.announceClose(client, code, reason);
    });
  }

  // An error in a listener of the application must not end the process
  private announceClose(client: BunWsClient, code: number, reason: string): void {
    try {
      client.emit(BunWsClient.events.close, code, Buffer.from(reason));
    } catch (error) {
      this.logger.error(error);
    }
  }

  private static receive(socket: BunSocket, message: WsMessage): void {
    const { client, server } = socket.data;

    if (client === null) return;

    if (server.isOverLimit(message)) {
      client.close(UpgradeRouter.messageTooBig);

      return;
    }

    // First, so that a listener may refuse it, and one that a handler adds gets only the next
    try {
      UpgradeRouter.announce(client, message);
    } finally {
      BunWsClient.readQueue(client).push(message);
    }
  }

  private static announce(client: BunWsClient, message: WsMessage): void {
    if (client.listenerCount(BunWsClient.events.message) === 0) return;

    // Text comes as bytes there too, as from the "ws" package
    const isBinary = typeof message !== 'string';

    client.emit(BunWsClient.events.message, isBinary ? message : Buffer.from(message), isBinary);
  }
}
