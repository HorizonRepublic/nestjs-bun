import { InvalidWsOptionError } from '../../errors/invalid-ws-option.error.ts';
import type { WsMessage, WsMessageParser } from '../../types/message.ts';
import type { BunWsAdapterOptions } from '../../types/options.ts';

/** The adapter's options, checked and with their defaults. */
export class WsLimits {
  public static readonly defaultMaxPayload: number = 2 ** 20;

  private static readonly most = 2 ** 32 - 1;
  private static readonly longestIdle = 960_000;
  private static readonly second = 1000;
  private static readonly aboveZero = 'a number above 0';

  public readonly parse: WsMessageParser;
  public readonly maxConcurrentMessages: number;
  public readonly maxPayload: number;
  public readonly maxSendBufferSize: number;
  public readonly idleSeconds: number;
  public readonly isCompressed: boolean;

  /** Null when closing does not wait for the running handlers. */
  public readonly gracePeriod: number | null;

  public constructor({
    messageParser,
    maxConcurrentMessages = 1000,
    maxPayload = WsLimits.defaultMaxPayload,
    maxSendBufferSize = 2 ** 24,
    idleTimeout = 120_000,
    perMessageDeflate = false,
    gracefulShutdown = false,
    gracePeriod = 10_000,
  }: BunWsAdapterOptions) {
    this.parse = messageParser ?? WsLimits.parseJson;
    this.maxConcurrentMessages = WsLimits.checkCount(maxConcurrentMessages);
    this.maxPayload = WsLimits.checkPayload(maxPayload);
    this.maxSendBufferSize = WsLimits.checkBytes('maxSendBufferSize', maxSendBufferSize);
    this.idleSeconds = WsLimits.readIdle(idleTimeout);
    this.isCompressed = perMessageDeflate;
    this.gracePeriod = gracefulShutdown ? WsLimits.check('gracePeriod', gracePeriod) : null;
  }

  public static checkPayload(bytes: number): number {
    return WsLimits.checkBytes('maxPayload', bytes);
  }

  private static checkCount(count: number): number {
    if (Number.isInteger(count) || count === Infinity) {
      return WsLimits.check('maxConcurrentMessages', count);
    }

    throw new InvalidWsOptionError('maxConcurrentMessages', count, 'a whole number above 0');
  }

  private static checkBytes(option: string, bytes: number): number {
    return Math.min(WsLimits.check(option, bytes), WsLimits.most);
  }

  private static check(option: string, value: unknown): number {
    if (typeof value === 'number' && value > 0) return value;

    throw new InvalidWsOptionError(option, value, WsLimits.aboveZero);
  }

  private static readIdle(milliseconds: unknown): number {
    const isValid =
      typeof milliseconds === 'number' && milliseconds >= 0 && milliseconds <= WsLimits.longestIdle;

    if (!isValid) {
      throw new InvalidWsOptionError(
        'idleTimeout',
        milliseconds,
        'milliseconds up to 960000, or 0',
      );
    }

    return Math.ceil(milliseconds / WsLimits.second);
  }

  // Anyone can send something else, so it is no error worth a log line
  private static parseJson(this: void, message: WsMessage): ReturnType<WsMessageParser> {
    try {
      return JSON.parse(String(message));
    } catch {
      return null;
    }
  }
}
