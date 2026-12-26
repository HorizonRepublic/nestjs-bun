import { EventEmitter } from 'node:events';

import { InvalidCloseCodeError } from '../errors/invalid-close-code.error.ts';
import { InvalidCloseReasonError } from '../errors/invalid-close-reason.error.ts';
import { SocketClosedError } from '../errors/socket-closed.error.ts';
import type {
  WsSendCallback,
  WsSendOptions,
  WsPayload,
  ProbeArguments,
  ProbeData,
} from '../types/message.ts';
import type { BunSocket, CodeRange, Goodbye } from '../types/socket.ts';
import type { MessageQueue } from './message-queue.ts';
import type { Outbox } from './outbox.ts';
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

  // Of the standard, but the silent ones only tell of a lost connection; and free for applications
  private static readonly standardCodes: CodeRange = { first: 1000, last: 1014 };
  private static readonly silentCodes: ReadonlySet<number> = new Set([1004, 1005, 1006]);
  private static readonly freeCodes: CodeRange = { first: 3000, last: 4999 };

  // What a control frame has left for it, in bytes
  private static readonly maxReasonLength = 123;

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

  // Not "private": an application keeps state of its own on a client, and may use any name for it
  readonly #socket: BunSocket;
  readonly #topicPrefix: string;
  readonly #outbox: Outbox;
  readonly #queue: MessageQueue;

  // Of the application, while the server lets its clients read all first
  #goodbye: Goodbye | null = null;

  private static readonly serverGoodbye: Goodbye = {
    code: BunWsClient.goingAway,
    reason: 'Going Away',
  };

  /** For the application, such as the user the handshake found. */
  public readonly data: Record<string, unknown> = {};

  /** @internal */
  public constructor(
    socket: BunSocket,
    topicPrefix: string,
    outbox: Outbox,
    queue: MessageQueue,

    /** The subprotocol agreed on, or an empty text. */
    public readonly protocol: string,
  ) {
    super();
    this.#socket = socket;
    this.#topicPrefix = topicPrefix;
    this.#outbox = outbox;
    this.#queue = queue;

    queue.answerThrough(this);
  }

  /** @internal */
  public static readQueue(client: BunWsClient): MessageQueue {
    return client.#queue;
  }

  /** 1 while it is open, 3 after that, as Bun has nothing in between; 2 only while the server closes. */
  public get readyState(): number {
    const { readyState } = this.#socket;

    return this.#goodbye !== null && readyState === this.OPEN ? this.CLOSING : readyState;
  }

  public get isOpen(): boolean {
    return this.readyState === this.OPEN;
  }

  /** Bytes that wait until the client reads. */
  public get bufferedAmount(): number {
    return this.#outbox.size;
  }

  public get isPaused(): boolean {
    return this.#queue.isPaused;
  }

  /** The callback runs once the message has left, so waiting for it keeps the pace of the client. */
  public send(message: WsPayload, callback?: WsSendCallback): void;
  public send(message: WsPayload, options: WsSendOptions, callback?: WsSendCallback): void;
  public send(
    message: WsPayload,
    options?: WsSendOptions | WsSendCallback | null,
    callback?: WsSendCallback,
  ): void {
    // "ws" takes null for no options too
    const [settings, done] =
      typeof options === 'function' ? [{}, options] : [options ?? {}, callback];

    if (!this.isOpen) {
      if (done !== undefined) this.#outbox.callSoon(done, new SocketClosedError());

      return;
    }

    this.#transmit(Payload.encode(message, settings.binary), settings.compress, done);
  }

  #transmit(
    payload: ReturnType<typeof Payload.encode>,
    compress: boolean | undefined,
    done: WsSendCallback | undefined,
  ): void {
    const status = this.#handOver(payload, compress);

    if (done === undefined) return;

    // Whoever waits for it then sends no faster than the client reads, as with "ws"
    if (status < 0) {
      this.#outbox.callOnceRead(done);

      return;
    }

    this.#outbox.callSoon(
      done,
      BunWsClient.isDropped(status, payload) ? new SocketClosedError() : undefined,
    );
  }

  // Bun may close the connection within it, and tell so at once
  #handOver(payload: ReturnType<typeof Payload.encode>, compress?: boolean): number {
    const status = this.#outbox.send(payload, compress);

    if (BunWsClient.isDropped(status, payload)) this.#queue.dropClient();

    return status;
  }

  // An empty message gives 0 as well
  private static isDropped(status: number, payload: ReturnType<typeof Payload.encode>): boolean {
    return status === 0 && Payload.measure(payload) > 0;
  }

  /**
   * Tells those who wait that the client has read what they sent, or has gone.
   *
   * @internal
   */
  public static settle(client: BunWsClient, error?: Error): void {
    if (error === undefined) client.#outbox.settle();
    else client.#outbox.release(error);
  }

  /** Takes the arguments of the "ws" package: data, whether to mask, and a callback. */
  public ping(data?: ProbeData | number | WsSendCallback, ...rest: ProbeArguments): void {
    this.#probe((bytes) => this.#socket.ping(bytes), [data, ...rest]);
  }

  public pong(data?: ProbeData | number | WsSendCallback, ...rest: ProbeArguments): void {
    this.#probe((bytes) => this.#socket.pong(bytes), [data, ...rest]);
  }

  #probe(send: (data?: ProbeData) => void, given: readonly unknown[]): void {
    const [data] = given;
    const done = given.find((value) => typeof value === 'function');
    const { isOpen } = this;

    if (isOpen) send(BunWsClient.readProbeData(data));

    if (done !== undefined) {
      this.#outbox.callSoon(() => {
        Reflect.apply(done, undefined, isOpen ? [] : [new SocketClosedError()]);
      });
    }
  }

  private static readProbeData(data: unknown): ProbeData | undefined {
    if (typeof data === 'string' || typeof data === 'number') return String(data);

    if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);

    return data instanceof ArrayBuffer ? data : undefined;
  }

  /**
   * Reads no more from the client until `resume()`, or until a graceful shutdown says goodbye to it:
   * what it sends from there on is lost.
   */
  public pause(): void {
    // Or its answer to the ping before a goodbye would not be read
    if (this.isOpen) this.#queue.hold();
  }

  public resume(): void {
    this.#queue.release();
  }

  public close(code?: number, reason?: string): void {
    if (!this.isOpen) return;

    if (code !== undefined && !BunWsClient.isCloseCode(code)) throw new InvalidCloseCodeError(code);

    // Bun would cut it without a word
    if (code !== undefined && Buffer.byteLength(reason ?? '') > BunWsClient.maxReasonLength) {
      throw new InvalidCloseReasonError(BunWsClient.maxReasonLength);
    }

    // Closing the server right after it would cut what the client has not read
    if (this.#queue.isEnding) {
      this.#prepareGoodbye({ code, reason });

      return;
    }

    // Bun sends what waits before the goodbye, but no longer tells how much of it is left
    this.#outbox.release();
    this.#socket.close(code, reason);
  }

  // As with "ws" it gets nothing new from here on, and is closed once it has read all
  #prepareGoodbye(goodbye: Goodbye): void {
    this.#goodbye = goodbye;

    // Before its streams end, which may publish something
    for (const topic of this.#socket.subscriptions) this.#socket.unsubscribe(topic);

    this.#queue.finish();

    if (!this.#queue.isOnHold) return;

    // Its answer to a ping has to be read, but the application wants none of its messages
    this.removeAllListeners(BunWsClient.events.message);
    this.resume();
  }

  /**
   * Begins the goodbye of a server that lets its clients read all first.
   *
   * @internal
   */
  public static sendAway(client: BunWsClient): void {
    client.#prepareGoodbye(BunWsClient.serverGoodbye);
  }

  /**
   * For a server that closes and will not wait for the client: what is not out yet may be lost.
   *
   * @internal
   */
  public static dismiss(client: BunWsClient): void {
    const { code, reason } = client.#goodbye ?? BunWsClient.serverGoodbye;

    client.#socket.close(code, reason);
  }

  private static isCloseCode(code: number): boolean {
    const { standardCodes, freeCodes, silentCodes } = BunWsClient;

    return (
      (BunWsClient.isWithin(code, standardCodes) && !silentCodes.has(code)) ||
      BunWsClient.isWithin(code, freeCodes)
    );
  }

  private static isWithin(code: number, { first, last }: CodeRange): boolean {
    return Number.isInteger(code) && code >= first && code <= last;
  }

  /** Drops the connection without a goodbye. */
  public terminate(): void {
    this.#socket.terminate();
  }

  /** Joins a topic of its gateway: `server.publish()` reaches every client of one at once. */
  public subscribe(topic: string): boolean {
    return this.isOpen && this.#socket.subscribe(this.#topicPrefix + topic);
  }

  public unsubscribe(topic: string): boolean {
    return this.#socket.unsubscribe(this.#topicPrefix + topic);
  }

  public isSubscribed(topic: string): boolean {
    return this.#socket.isSubscribed(this.#topicPrefix + topic);
  }

  /** To the other clients of a topic. */
  public publish(topic: string, message: WsPayload, options: WsSendOptions = {}): void {
    this.#socket.publish(
      this.#topicPrefix + topic,
      Payload.encode(message, options.binary),
      options.compress,
    );
  }
}
