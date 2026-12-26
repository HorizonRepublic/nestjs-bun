import { JsonDepth, OptionNames, Time } from '@nestjs-bun/platform/internal';

import { InvalidWsOptionError } from '../../errors/invalid-ws-option.error.ts';
import type { WsMessage, WsMessageParser } from '../../types/message.ts';
import type { BunWsAdapterOptions } from '../../types/options.ts';

type SendLimits = Pick<WsLimits, 'maxSendBufferSize' | 'stalledBufferSize' | 'stalledTimeout'>;

/** The adapter's options, checked and with their defaults. */
export class WsLimits {
  private static readonly names = new OptionNames<BunWsAdapterOptions>(
    'BunWsAdapter',
    {
      messageParser: true,
      maxConcurrentMessages: true,
      maxPayload: true,
      maxSendBufferSize: true,
      stalledBufferSize: true,
      stalledTimeout: true,
      idleTimeout: true,
      perMessageDeflate: true,
      allowedOrigins: true,
      gracefulShutdown: true,
      gracePeriod: true,
      trustProxy: true,
    },
    {
      cors: 'browsers do not apply CORS to WebSocket, so set "allowedOrigins"',
      unclaimedUpgradeTimeout: 'Bun leaves no upgrade unclaimed, so remove it',
    },
  );

  public static readonly defaultMaxPayload: number = 2 ** 20;

  private static readonly most = 2 ** 32 - 1;
  private static readonly longestIdle: number = Time.toMs({ minutes: 16 });
  private static readonly defaultIdle: number = Time.toMs({ minutes: 2 });
  private static readonly defaultStalled: number = Time.toMs({ seconds: 10 });
  private static readonly defaultGracePeriod: number = Time.toMs({ seconds: 10 });
  private static readonly aboveZero = 'a number above 0';

  private parser: WsMessageParser;
  public readonly maxConcurrentMessages: number;
  public readonly maxPayload: number;
  public readonly maxSendBufferSize: number;
  public readonly stalledBufferSize: number;
  public readonly stalledTimeout: number;
  public readonly idleSeconds: number;

  /** How long a client that is not read from may take nothing of what waits for it; 0 for no limit. */
  public readonly stalledSeconds: number;
  public readonly isCompressed: boolean;

  /** Null when closing does not wait for the running handlers. */
  public readonly gracePeriod: number | null;

  public constructor(options: BunWsAdapterOptions) {
    WsLimits.names.assertKnown(options);

    const {
      messageParser,
      maxConcurrentMessages = 1000,
      maxPayload = WsLimits.defaultMaxPayload,
      idleTimeout = WsLimits.defaultIdle,
      perMessageDeflate = false,
      gracefulShutdown,
      gracePeriod,
    } = options;

    this.parser = WsLimits.checkParser(messageParser ?? WsLimits.parseJson);
    this.maxConcurrentMessages = WsLimits.checkCount(maxConcurrentMessages);
    this.maxPayload = WsLimits.checkPayload(maxPayload);

    const { maxSendBufferSize, stalledBufferSize, stalledTimeout } =
      WsLimits.readSendLimits(options);

    this.maxSendBufferSize = maxSendBufferSize;
    this.stalledBufferSize = stalledBufferSize;
    this.stalledTimeout = stalledTimeout;
    this.idleSeconds = WsLimits.readIdle(idleTimeout);
    this.stalledSeconds = this.idleSeconds || WsLimits.fallBack(stalledTimeout);
    this.isCompressed = WsLimits.checkSwitch('perMessageDeflate', perMessageDeflate);

    // Null counts as not given, as in WsAdapter
    const isGraceful = WsLimits.checkSwitch('gracefulShutdown', gracefulShutdown ?? false);

    this.gracePeriod = isGraceful
      ? WsLimits.check('gracePeriod', gracePeriod ?? WsLimits.defaultGracePeriod)
      : null;
  }

  private static readSendLimits({
    maxSendBufferSize = 2 ** 26,
    stalledBufferSize = 2 ** 23,
    stalledTimeout = WsLimits.defaultStalled,
  }: BunWsAdapterOptions): SendLimits {
    return {
      maxSendBufferSize: WsLimits.checkBytes('maxSendBufferSize', maxSendBufferSize),
      stalledBufferSize: WsLimits.checkBytes('stalledBufferSize', stalledBufferSize),
      stalledTimeout: WsLimits.checkTime('stalledTimeout', stalledTimeout),
    };
  }

  public get parse(): WsMessageParser {
    return this.parser;
  }

  public setParser(parser: unknown): void {
    this.parser = WsLimits.checkParser(parser);
  }

  private static checkParser(parser: unknown): WsMessageParser {
    if (WsLimits.isParser(parser)) return parser;

    throw new InvalidWsOptionError('messageParser', parser, 'a function that takes a message');
  }

  private static isParser(value: unknown): value is WsMessageParser {
    return typeof value === 'function';
  }

  // Without types, "false" as a text would turn the option on
  private static checkSwitch(option: string, value: unknown): boolean {
    if (typeof value === 'boolean') return value;

    throw new InvalidWsOptionError(option, value, 'true or false');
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

  private static checkTime(option: string, value: unknown): number {
    if (typeof value === 'number' && (value === 0 || value >= Time.second)) return value;

    throw new InvalidWsOptionError(option, value, 'milliseconds from 1000, or 0 to switch it off');
  }

  // Without a limit for idle clients nothing else ends one that is there, or gone, and never reads
  private static fallBack(stalledTimeout: number): number {
    return stalledTimeout === 0 ? 0 : Math.max(WsLimits.defaultIdle, stalledTimeout) / Time.second;
  }

  private static readIdle(milliseconds: unknown): number {
    const isValid =
      typeof milliseconds === 'number' &&
      milliseconds <= WsLimits.longestIdle &&
      (milliseconds === 0 || milliseconds >= Time.second);

    if (!isValid) {
      throw new InvalidWsOptionError(
        'idleTimeout',
        milliseconds,
        'milliseconds, not the seconds of Bun.serve: 0 for no limit, or 1000 to 960000',
      );
    }

    return Math.ceil(milliseconds / Time.second);
  }

  // Anyone can send something else, so it is no error worth a log line
  private static parseJson(this: void, message: WsMessage): ReturnType<WsMessageParser> {
    const text = String(message);

    if (JsonDepth.isExceeded(text)) return null;

    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
}
