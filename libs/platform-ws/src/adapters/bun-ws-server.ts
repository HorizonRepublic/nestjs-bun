import { EventEmitter } from 'node:events';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import { ServerClosedError } from '../errors/server-closed.error.ts';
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
  private static readonly headersEvent = 'headers';

  // Of RFC 6455, for every server
  private static readonly acceptGuid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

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
  private isEnding = false;
  private hasEnded = false;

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

  /**
   * The headers of the handshake, with the lines that listeners of "headers" have added, as "ws" has it.
   *
   * @internal
   */
  public buildHeaders(request: BunHttpRequest, own: Readonly<Record<string, string>>): Headers {
    const headers = new Headers(own);

    if (this.listenerCount(BunWsServer.headersEvent) === 0) return headers;

    const written = BunWsServer.listHandshake(request);
    const chosen = Object.entries(own).filter(([, value]) => value !== '');
    const lines = [...written, ...chosen.map(([name, value]) => `${name}: ${value}`)];

    this.emit(BunWsServer.headersEvent, lines, request);

    // An empty one stays, or Bun would choose a protocol itself
    for (const name of Object.keys(own)) headers.set(name, '');

    for (const line of lines) {
      if (written.includes(line)) continue;

      const nameEnd = line.indexOf(':');
      const name = line.slice(0, nameEnd);
      const value = line.slice(nameEnd + 1).trim();

      if (headers.get(name) === '') headers.set(name, value);
      else headers.append(name, value);
    }

    return headers;
  }

  // What Bun writes itself, for listeners to read as with "ws"
  private static listHandshake({ headers }: BunHttpRequest): readonly string[] {
    const key = `${String(headers['sec-websocket-key'])}${BunWsServer.acceptGuid}`;
    const accept = new Bun.CryptoHasher('sha1').update(key).digest('base64');

    return [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
    ];
  }

  /** @internal */
  public attach(server: Bun.Server<unknown>): void {
    this.bunServer = server;
  }

  /** @internal */
  public disconnect(client: BunWsClient): void {
    this.#clients.delete(client);
    if (this.isClosed) this.endOnceEmpty();
  }

  // After the "close" of the last client, which comes in the next tick
  private endOnceEmpty(): void {
    if (this.isEnding || this.#clients.size > 0) return;

    this.isEnding = true;

    const end = (): void => {
      this.hasEnded = true;
      this.emit(BunWsServer.closeEvent);
    };

    process.nextTick(() => {
      process.nextTick(end);
    });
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

  /**
   * Lets no new client in; those connected stay. Calls back once the last of them is gone, though a
   * slow one may still read, or with an error when the server had closed before.
   */
  public close(callback?: (error?: Error) => void): void {
    const { hasEnded } = this;

    // Code without types may give null, as "ws" takes it
    if (callback) {
      this.once(BunWsServer.closeEvent, () => {
        if (hasEnded) callback(new ServerClosedError());
        else callback();
      });
    }

    this.isClosed = true;

    if (hasEnded) process.nextTick(() => this.emit(BunWsServer.closeEvent));
    else this.endOnceEmpty();
  }
}
