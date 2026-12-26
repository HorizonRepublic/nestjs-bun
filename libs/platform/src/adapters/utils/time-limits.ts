import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import type { TimeLimitOptions } from '../../types/options.ts';
import type { BinaryBody } from '../../types/response.ts';
import { Time } from './time.ts';

/** How long the server waits for a client that sends or takes nothing, in the seconds Bun counts. */
export class TimeLimits {
  public static readonly none = 0;
  public static readonly shortest = 1;

  /** In milliseconds: a timer takes a longer time for none at all. */
  public static readonly longestTimer: number = 2 ** 31 - 1;

  // Bun.serve takes no more
  private static readonly highestMs: number = Time.toMs({ seconds: 255 });

  private static readonly defaultIdleMs: number = Time.toMs({ seconds: 10 });
  private static readonly defaultBodyMs: number = Time.toMs({ minutes: 1 });

  // A player pauses the download of a video, which a short answer never needs
  private static readonly shortestDownload = 120;

  /** How long a client may take the end of a large answer when nothing else limits it. */
  public static readonly longestTakeMs: number = TimeLimits.shortestDownload * Time.second;

  // Up to here the system takes an answer whole, and any client reads it in time
  private static readonly smallAnswer = 2 ** 16;
  private static readonly bytesPerCharacter = 3;

  private idleSeconds: number;
  private bodySeconds: number;

  public constructor(options: TimeLimitOptions = {}) {
    const { idleTimeout = TimeLimits.defaultIdleMs, bodyTimeout = TimeLimits.defaultBodyMs } =
      options;

    this.idleSeconds = TimeLimits.readOption('idleTimeout', idleTimeout);
    this.bodySeconds = TimeLimits.readOption('bodyTimeout', bodyTimeout);
  }

  /** Between requests, or for the client to take an answer. */
  public get idle(): number {
    return this.idleSeconds;
  }

  /** For a whole body, or for each part of one that is read as a stream. */
  public get body(): number {
    return this.bodySeconds;
  }

  /** Whether a client may need more than the idle limit to take an answer. */
  public static isLarge(body: string | BinaryBody | null | undefined): boolean {
    // JSON gives nothing for some values, whatever its type says
    if (body === null || body === undefined) return false;

    return typeof body === 'string'
      ? TimeLimits.isLargeText(body)
      : TimeLimits.isLargeSize(body.byteLength);
  }

  // Counted only where it matters: a character takes three bytes at most
  private static isLargeText(text: string): boolean {
    if (TimeLimits.isLargeSize(text.length)) return true;

    return (
      TimeLimits.isLargeSize(text.length * TimeLimits.bytesPerCharacter) &&
      TimeLimits.isLargeSize(Buffer.byteLength(text))
    );
  }

  public static isLargeSize(size: number): boolean {
    return size > TimeLimits.smallAnswer;
  }

  /** For the client to take a file, or another large answer. */
  public get download(): number {
    return this.idleSeconds === TimeLimits.none
      ? TimeLimits.none
      : Math.max(this.idleSeconds, TimeLimits.shortestDownload);
  }

  /** The longer of two; none is longer than any. */
  public static pickLonger(one: number, other: number): number {
    return one === TimeLimits.none || other === TimeLimits.none
      ? TimeLimits.none
      : Math.max(one, other);
  }

  /**
   * By a name of Node, which counts further than Bun: a longer time is none, as a proxy that keeps
   * connections for so long would otherwise meet closed ones.
   */
  public setIdle(milliseconds: number): void {
    this.idleSeconds =
      milliseconds > TimeLimits.highestMs
        ? TimeLimits.none
        : TimeLimits.readSeconds('keepAliveTimeout', milliseconds);
  }

  public raiseIdle(milliseconds: number): void {
    const { idleSeconds } = this;

    this.setIdle(milliseconds);
    this.idleSeconds = TimeLimits.pickLonger(idleSeconds, this.idleSeconds);
  }

  /** The same, but a longer time is the longest Bun counts: a client must not stop for good. */
  public setBody(milliseconds: number): void {
    this.bodySeconds = TimeLimits.readSeconds(
      'requestTimeout',
      milliseconds > TimeLimits.highestMs ? TimeLimits.highestMs : milliseconds,
    );
  }

  public static toMilliseconds(seconds: number): number {
    return seconds * Time.second;
  }

  // Bun.serve has an option of the same name in seconds, so 30 is most likely a mistake
  private static readOption(name: string, value: unknown): number {
    const { highestMs } = TimeLimits;

    if (typeof value === 'number' && value > 0 && value < Time.second) {
      throw new InvalidAdapterOptionError(
        name,
        value,
        `milliseconds, not the seconds of Bun.serve: 0 for no limit, or ${Time.second} to ${highestMs}`,
      );
    }

    return TimeLimits.readSeconds(name, value);
  }

  private static readSeconds(name: string, value: unknown): number {
    const { highestMs } = TimeLimits;

    if (typeof value !== 'number' || !(value >= 0 && value <= highestMs)) {
      throw new InvalidAdapterOptionError(
        name,
        value,
        `milliseconds from 0, for no limit, to ${highestMs}`,
      );
    }

    // Up, or a limit below a second would become none
    return Math.ceil(value / Time.second);
  }
}
