import { EventEmitter } from 'node:events';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { WsSendOptions, WsMessage, WsPayload } from '../types/message.ts';
import { BunWsClient } from './bun-ws-client.ts';
import type { Handshake } from './handshake.ts';
import { Payload } from './utils/payload.ts';

/**
 * The server of the gateways on one path: what `@WebSocketServer()` gives.
 *
 * @publicApi
 */
export class BunWsServer extends EventEmitter {
  private static readonly connection = 'connection';
  private static readonly closeEvent = 'close';

  // Topics belong to the whole of Bun's server, which other paths may share
  private static nextId = 0;
  private static readonly everyone = '*';
  private static readonly topicStart = ':';

  readonly #clients = new Set<BunWsClient>();

  /** Those connected now. */
  public readonly clients: ReadonlySet<BunWsClient> = this.#clients;

  /** @internal */
  public readonly topicPrefix: string;

  /** @internal */
  public readonly everyoneTopic: string;

  private bunServer: Bun.Server<unknown> | null = null;
  private isClosed = false;

  /** @internal */
  public constructor(
    public readonly path: string,
    private payloadLimit: number,

    /** @internal */
    public readonly handshake: Handshake,
  ) {
    super();
    this.topicPrefix = `${BunWsServer.nextId++}${BunWsServer.topicStart}`;
    this.everyoneTopic = BunWsServer.everyone + this.topicPrefix;
  }

  /** @internal */
  public get maxPayload(): number {
    return this.payloadLimit;
  }

  /**
   * For a server that was made without the adapter whose limit it has to keep.
   *
   * @internal
   */
  public capPayload(bytes: number): void {
    this.payloadLimit = Math.min(this.payloadLimit, bytes);
  }

  /** Whether new clients may still connect. */
  public isAccepting(): boolean {
    return !this.isClosed;
  }

  /**
   * Whether a message is larger than this gateway takes, though not than the port does.
   *
   * @internal
   */
  public isOverLimit(message: WsMessage): boolean {
    // No character takes more than three bytes
    if (message.length * 3 <= this.maxPayload) return false;

    return Buffer.byteLength(message) > this.maxPayload;
  }

  /** @internal */
  public attach(server: Bun.Server<unknown>): void {
    this.bunServer = server;
  }

  /** @internal */
  public disconnect(client: BunWsClient): void {
    this.#clients.delete(client);
  }

  /** @internal */
  public connect(client: BunWsClient, request: BunHttpRequest): void {
    this.#clients.add(client);
    this.greet(client, request);
  }

  /** @internal */
  protected greet(client: BunWsClient, request: BunHttpRequest): void {
    this.emit(BunWsServer.connection, client, request);
  }

  /** To every client, written once: faster than `send()` for each of them. */
  public broadcast(message: WsPayload, options?: WsSendOptions): void {
    this.publishRaw(this.everyoneTopic, message, options);
  }

  /** To every client that subscribed to the topic. */
  public publish(topic: string, message: WsPayload, options?: WsSendOptions): void {
    this.publishRaw(this.topicPrefix + topic, message, options);
  }

  private publishRaw(topic: string, message: WsPayload, options: WsSendOptions = {}): void {
    this.bunServer?.publish(topic, Payload.encode(message, options.binary), options.compress);
  }

  /** Lets no new client in; those connected stay. */
  public close(callback?: () => void): void {
    if (!this.isClosed) {
      this.isClosed = true;
      this.emit(BunWsServer.closeEvent);
    }

    callback?.();
  }
}
