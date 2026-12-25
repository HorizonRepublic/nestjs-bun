import { EventEmitter } from 'node:events';

import { Logger } from '@nestjs/common';

import { SocketClosedError } from '../errors/socket-closed.error.ts';
import type { WsSendCallback, WsSendOptions, WsPayload } from '../types/message.ts';
import type { BunSocket } from '../types/socket.ts';
import type { MessageQueue } from './message-queue.ts';
import { Payload } from './utils/payload.ts';

/**
 * A connected client: what `handleConnection()` and `@ConnectedSocket()` get.
 *
 * Why not Bun's socket itself: gateways use the events and methods of the "ws" package.
 *
 * @publicApi
 */
export class BunWsClient extends EventEmitter {
  /** @internal */
  public static readonly events = {
    message: 'message',
    close: 'close',
    ping: 'ping',
    pong: 'pong',
  } as const;

  private static readonly logger = new Logger(BunWsClient.name);

  // The states, which code for the "ws" package reads from a client
  public readonly CONNECTING = 0;
  public readonly OPEN = 1;
  public readonly CLOSING = 2;
  public readonly CLOSED = 3;

  /**
   * The code for a server that stops.
   *
   * @internal
   */
  public static readonly goingAway = 1001;

  /** For the application, such as the user the handshake found. */
  public readonly data: Record<string, unknown> = {};

  // Callbacks of messages that still wait for the client to read
  private unsent: WsSendCallback[] = [];

  /** @internal */
  public constructor(
    private readonly socket: BunSocket,
    private readonly topicPrefix: string,

    /** @internal */
    public readonly queue: MessageQueue,

    /** The subprotocol agreed on, or an empty text. */
    public readonly protocol: string,
  ) {
    super();
  }

  /** 1 while it is open, 3 after that, as Bun has nothing in between. */
  public get readyState(): number {
    return this.socket.readyState;
  }

  public get isOpen(): boolean {
    return this.socket.readyState === this.OPEN;
  }

  /** Bytes that wait until the client reads. */
  public get bufferedAmount(): number {
    return this.socket.getBufferedAmount();
  }

  public get isPaused(): boolean {
    return this.queue.isPaused;
  }

  /** The callback runs once the message has left, so waiting for it keeps the pace of the client. */
  public send(message: WsPayload, callback?: WsSendCallback): void;
  public send(message: WsPayload, options: WsSendOptions, callback?: WsSendCallback): void;
  public send(
    message: WsPayload,
    options: WsSendOptions | WsSendCallback = {},
    callback?: WsSendCallback,
  ): void {
    const [settings, done] = typeof options === 'function' ? [{}, options] : [options, callback];

    if (!this.isOpen) {
      done?.(new SocketClosedError());

      return;
    }

    this.transmit(Payload.encode(message, settings.binary), settings.compress, done);
  }

  private transmit(
    payload: ReturnType<typeof Payload.encode>,
    compress: boolean | undefined,
    done: WsSendCallback | undefined,
  ): void {
    const status = this.socket.send(payload, compress);

    const isDropped = status === 0 && Payload.measure(payload) > 0;

    if (status < 0) this.queue.checkBuffer();

    // Bun drops the client too, but not while its socket is paused
    if (isDropped) this.terminate();
    if (done === undefined) return;

    // Whoever waits for it then sends no faster than the client reads, as with "ws"
    if (status < 0) {
      this.unsent.push(done);

      return;
    }

    done(...(isDropped ? [new SocketClosedError()] : []));
  }

  /**
   * Tells those who wait that the client has read what they sent, or has gone.
   *
   * @internal
   */
  public settle(error?: Error): void {
    if (this.unsent.length === 0 || (error === undefined && this.bufferedAmount > 0)) return;

    const callbacks = this.unsent;

    this.unsent = [];

    for (const callback of callbacks) this.callBack(callback, error);
  }

  // One that throws must not keep the others, or the "close" event, from coming
  private callBack(callback: WsSendCallback, error: Error | undefined): void {
    try {
      callback(...(error === undefined ? [] : [error]));
    } catch (failure) {
      BunWsClient.logger.error(failure);
    }
  }

  public ping(data?: string | Bun.BufferSource): void {
    this.socket.ping(data);
  }

  public pong(data?: string | Bun.BufferSource): void {
    this.socket.pong(data);
  }

  /** Reads no more from the client until `resume()`. */
  public pause(): void {
    this.queue.hold();
  }

  public resume(): void {
    this.queue.release();
  }

  public close(code?: number, reason?: string): void {
    this.socket.close(code, reason);
  }

  /** Drops the connection without a goodbye. */
  public terminate(): void {
    this.socket.terminate();
  }

  /** Joins a topic of its gateway: `server.publish()` reaches every client of one at once. */
  public subscribe(topic: string): boolean {
    return this.socket.subscribe(this.topicPrefix + topic);
  }

  public unsubscribe(topic: string): boolean {
    return this.socket.unsubscribe(this.topicPrefix + topic);
  }

  public isSubscribed(topic: string): boolean {
    return this.socket.isSubscribed(this.topicPrefix + topic);
  }

  /** To the other clients of a topic. */
  public publish(topic: string, message: WsPayload, options: WsSendOptions = {}): void {
    this.socket.publish(
      this.topicPrefix + topic,
      Payload.encode(message, options.binary),
      options.compress,
    );
  }
}
