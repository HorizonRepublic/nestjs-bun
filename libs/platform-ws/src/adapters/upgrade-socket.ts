import { EventEmitter } from 'node:events';

import { Logger } from '@nestjs/common';

import { RawSocketError } from '../errors/raw-socket.error.ts';
import type { BunWsServer } from './bun-ws-server.ts';

/**
 * Stands for the socket in the "upgrade" event of the HTTP server.
 *
 * Why no real one: Bun answers the handshake itself, and shows the connection to nobody before.
 */
export class UpgradeSocket extends EventEmitter {
  private readonly logger = new Logger(UpgradeSocket.name);
  private owner: BunWsServer | null = null;
  private isAnswered = false;
  private isDestroyed = false;

  public get readable(): boolean {
    return !this.isAnswered;
  }

  public get writable(): boolean {
    return !this.isAnswered && this.owner === null && !this.isDestroyed;
  }

  public claim(server: BunWsServer): void {
    this.owner ??= server;
  }

  /** The server that has taken the client; null when none did, or a listener refused the client. */
  public settle(): BunWsServer | null {
    this.isAnswered = true;

    return this.isDestroyed ? null : this.owner;
  }

  /** What the "ws" package answers the handshake with; it could not go on without a real socket. */
  public write(): void {
    this.refuse();
  }

  public end(): void {
    this.refuse();
  }

  public destroy(): this {
    // Such as "ws" after an asynchronous verifyClient; Nest does it at once for other paths
    if (this.isAnswered && this.owner === null && !this.isDestroyed) this.refuse();

    this.isDestroyed = true;

    return this;
  }

  // Nothing would catch an error that comes later, and the process would end
  private refuse(): void {
    const error = new RawSocketError();

    if (!this.isAnswered) throw error;

    this.isDestroyed = true;
    this.logger.error(error);
  }
}
