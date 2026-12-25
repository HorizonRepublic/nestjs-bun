import type { EventEmitter } from 'node:events';

import type { GatewayHandler } from '../types/http-server.ts';
import type { BunServer } from '../types/route.ts';
import type { BunHttpRequest } from './bun-http-request.ts';

type Settings = Bun.WebSocketHandler<unknown>;

/**
 * Several gateway handlers on one server, such as Socket.IO next to GraphQL subscriptions.
 *
 * Why: Bun has one set of WebSocket settings and callbacks for the whole server.
 */
export class GatewayGroup implements GatewayHandler {
  // The one that listens for "upgrade" takes every path, so it comes last
  private readonly handlers: readonly GatewayHandler[];

  public constructor(handlers: readonly GatewayHandler[]) {
    this.handlers = handlers.toSorted(
      (one, other) =>
        Number(one.listenForUpgrades !== undefined) - Number(other.listenForUpgrades !== undefined),
    );
  }

  public get websocket(): Settings {
    const all = this.handlers.map((handler) => ({ handler, settings: handler.websocket }));
    const settings = all.map((one) => one.settings);

    // Called for every message, so a plain loop
    const find = (data: unknown): Settings | undefined => {
      for (const one of all) if (one.handler.owns(data)) return one.settings;

      return undefined;
    };

    return {
      ...GatewayGroup.mergeLimits(settings),

      open: (socket) => find(socket.data)?.open?.(socket),
      message: (socket, message) => find(socket.data)?.message?.(socket, message),
      drain: (socket) => find(socket.data)?.drain?.(socket),
      close: (socket, code, reason) => find(socket.data)?.close?.(socket, code, reason),
      ping: (socket, data) => find(socket.data)?.ping?.(socket, data),
      pong: (socket, data) => find(socket.data)?.pong?.(socket, data),

      // Bun does not say whose it is, and every handler only logs it
      error: (...failure) => settings[0]?.error?.(...failure),
    };
  }

  // Bun checks these for all sockets alike. Handlers check the size of their own messages, but not
  // what waits for a slow client, so there the lower limit counts for both
  private static mergeLimits(settings: readonly Settings[]): Partial<Settings> {
    // Socket.IO, without pings of Bun, looks after its clients itself
    const watched = settings.filter(({ sendPings }) => sendPings !== false);
    const idle = watched.map(({ idleTimeout = 0 }) => idleTimeout);

    return {
      maxPayloadLength: Math.max(...settings.map(({ maxPayloadLength = 0 }) => maxPayloadLength)),
      backpressureLimit: Math.min(
        ...settings.map(({ backpressureLimit = Infinity }) => backpressureLimit),
      ),
      closeOnBackpressureLimit: true,
      idleTimeout: idle.includes(0) ? 0 : Math.max(0, ...idle),
      sendPings: watched.length > 0,
      perMessageDeflate: settings.some(({ perMessageDeflate }) => Boolean(perMessageDeflate)),
    };
  }

  public owns(data: unknown): boolean {
    return this.handlers.some((handler) => handler.owns(data));
  }

  public serves(path: string, webRequest: Request): boolean {
    return this.find(path, webRequest) !== undefined;
  }

  public async handle(
    request: BunHttpRequest,
    webRequest: Request,
    server: BunServer,
    path: string,
  ): Promise<Response | undefined> {
    return this.find(path, webRequest)?.handle(request, webRequest, server, path);
  }

  public listenForUpgrades(server: EventEmitter): void {
    for (const handler of this.handlers) handler.listenForUpgrades?.(server);
  }

  private find(path: string, webRequest: Request): GatewayHandler | undefined {
    return this.handlers.find((handler) => handler.serves(path, webRequest));
  }
}
