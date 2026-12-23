import { EventEmitter } from 'node:events';

import { RawSocketError } from '../errors/raw-socket.error.ts';
import type { BunWsServer } from './bun-ws-server.ts';

/**
 * Stands for the socket in the "upgrade" event of the HTTP server.
 *
 * Why no real one: Bun answers the handshake itself, and shows the connection to nobody before.
 */
export class UpgradeSocket extends EventEmitter {
  public readonly readable = true;
  private owner: BunWsServer | null = null;
  private isDestroyed = false;

  /** The server that takes the client; null when no listener wanted it. */
  public get server(): BunWsServer | null {
    return this.isDestroyed ? null : this.owner;
  }

  public get writable(): boolean {
    return this.owner === null && !this.isDestroyed;
  }

  public claim(server: BunWsServer): void {
    this.owner ??= server;
  }

  /** What the "ws" package answers the handshake with; it could not go on without a real socket. */
  public write(): never {
    throw new RawSocketError();
  }

  public end(): never {
    throw new RawSocketError();
  }

  public destroy(): this {
    this.isDestroyed = true;

    return this;
  }
}
