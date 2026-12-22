import { EventEmitter } from 'node:events';

import { SocketClosedError } from '../errors/socket-closed.error.ts';
import type { SendCallback, SendOptions, WsPayload } from '../types/message.ts';
import type { BunSocket } from '../types/socket.ts';
import type { MessageQueue } from './message-queue.ts';
import { Payload } from './utils/payload.ts';

/**
 * A connected client: what `handleConnection()` and `@ConnectedSocket()` get.
 *
 * Why not Bun's socket itself: gateways use the events and methods of the "ws" package.
 */
export class BunWsClient extends EventEmitter {
  public static readonly events = {
    message: 'message',
    close: 'close',
    ping: 'ping',
    pong: 'pong',
  } as const;

  // The states, which code for the "ws" package reads from a client
  public readonly CONNECTING = 0;
  public readonly OPEN = 1;
  public readonly CLOSING = 2;
  public readonly CLOSED = 3;

  /** The code for a server that stops. */
  public static readonly goingAway = 1001;

  /** For the application, such as the user the handshake found. */
  public readonly data: Record<string, unknown> = {};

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

  /** The callback runs once Bun has the message, not once the client does. */
  public send(message: WsPayload, callback?: SendCallback): void;
  public send(message: WsPayload, options: SendOptions, callback?: SendCallback): void;
  public send(
    message: WsPayload,
    options: SendOptions | SendCallback = {},
    callback?: SendCallback,
  ): void {
    const settings = typeof options === 'function' ? {} : options;
    const done = typeof options === 'function' ? options : callback;

    if (!this.isOpen) {
      done?.(new SocketClosedError());

      return;
    }

    const payload = Payload.encode(message, settings.binary);
    const status = this.socket.send(payload, settings.compress);

    if (status < 0) this.queue.checkBuffer();

    // Bun has dropped it, and will drop the client that does not read; nothing sent is 0 too
    const isDropped = status === 0 && Payload.measure(payload) > 0;

    done?.(...(isDropped ? [new SocketClosedError()] : []));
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
  public publish(topic: string, message: WsPayload, options: SendOptions = {}): void {
    this.socket.publish(
      this.topicPrefix + topic,
      Payload.encode(message, options.binary),
      options.compress,
    );
  }
}
