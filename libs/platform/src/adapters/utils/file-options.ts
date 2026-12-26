import { resolve } from 'node:path';

import { InvalidSendFileError } from '../../errors/invalid-send-file.error.ts';
import type {
  ByteRange,
  DotfilesRule,
  BunSendFileOptions,
  SendFileSettings,
} from '../../types/send-file.ts';
import { HeaderLine } from './header-line.ts';
import { Time } from './time.ts';

/** Checks the options of `response.sendFile()` and fills in the defaults of Express. */
export abstract class FileOptions {
  private static readonly dotfilesRules: readonly DotfilesRule[] = ['allow', 'deny', 'ignore'];

  private static readonly known: Readonly<Record<keyof BunSendFileOptions, true>> = {
    root: true,
    dotfiles: true,
    headers: true,
    maxAge: true,
    immutable: true,
    cacheControl: true,
    lastModified: true,
    etag: true,
    acceptRanges: true,
    index: true,
    extensions: true,
    start: true,
    end: true,
  };

  // A year, the most a cache should be told
  private static readonly longestSeconds: number = Time.toMs({ days: 365 }) / Time.second;

  // The texts of the "ms" package, which Express reads them with: "1d", "7 days", "2 hrs"
  private static readonly duration =
    /^(-?(?:\d+(?:\.\d+)?|\.\d+)) *(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)?$/i;

  private static readonly unitMs: Readonly<Record<string, number>> = {
    s: Time.second,
    m: Time.toMs({ minutes: 1 }),
    h: Time.toMs({ hours: 1 }),
    d: Time.toMs({ days: 1 }),
    w: Time.toMs({ days: 7 }),
    y: Time.toMs({ days: 365, hours: 6 }),
  };

  public static read(options: BunSendFileOptions): SendFileSettings {
    FileOptions.assertKnown(options);

    const { root, dotfiles = 'ignore', headers = {}, index = 'index.html' } = options;

    if (!FileOptions.dotfilesRules.includes(dotfiles)) {
      throw new InvalidSendFileError('option "dotfiles"', '"allow", "deny" or "ignore"');
    }

    return {
      root: root === undefined || FileOptions.isUnset(root) ? null : resolve(root),
      dotfiles,
      headers: FileOptions.copyHeaders(headers),
      cacheControl: options.cacheControl === false ? null : FileOptions.describeCache(options),
      hasLastModified: options.lastModified !== false,
      hasEtag: options.etag !== false,
      acceptsRanges: options.acceptRanges !== false,
      index: index === false ? [] : [index].flat(),
      extensions: FileOptions.readExtensions(options.extensions),
      part: FileOptions.readPart(options),
    };
  }

  // One name without a list works too, as in Express
  private static readExtensions(extensions: unknown = false): readonly string[] {
    const names: readonly unknown[] = extensions === false ? [] : [extensions].flat();

    if (names.every((name) => typeof name === 'string')) return names;

    throw new InvalidSendFileError('option "extensions"', 'a list of names, or false');
  }

  private static readPart(options: BunSendFileOptions): ByteRange {
    const start = options.start ?? 0;
    const end = options.end ?? Infinity;
    const isStart = Number.isSafeInteger(start) && start >= 0;
    const isEnd = end === Infinity || Number.isSafeInteger(end);

    if (isStart && isEnd && end >= start) return { start, end };

    throw new InvalidSendFileError('options "start" and "end"', 'the first and the last byte');
  }

  // A mistyped "root" or "dotfiles" would open more than was meant
  private static assertKnown(options: BunSendFileOptions): void {
    for (const [name, value] of Object.entries(options)) {
      if (value === undefined || Object.hasOwn(FileOptions.known, name)) continue;

      throw new InvalidSendFileError(`option "${name}"`, Object.keys(FileOptions.known).join(', '));
    }
  }

  // Checked while the handler can still catch it, and copied, so that this is what is sent
  private static copyHeaders(given: NonNullable<BunSendFileOptions['headers']>): typeof given {
    const headers = { ...given };
    const probe = new Headers();

    for (const [name, value] of Object.entries(headers)) {
      for (const line of [value].flat()) probe.append(name, HeaderLine.read(name, line));
    }

    return headers;
  }

  private static describeCache({ maxAge = 0, immutable = false }: BunSendFileOptions): string {
    const seconds = Math.max(0, Math.floor(FileOptions.readMs(maxAge) / Time.second));
    const text = `public, max-age=${Math.min(seconds, FileOptions.longestSeconds)}`;

    return immutable ? `${text}, immutable` : text;
  }

  // As by an empty variable of the environment
  private static isUnset(value: unknown): boolean {
    return value === null || value === '';
  }

  private static readMs(maxAge: unknown): number {
    if (FileOptions.isUnset(maxAge)) return 0;
    if (typeof maxAge === 'number' && !Number.isNaN(maxAge)) return maxAge;

    const text = typeof maxAge === 'string' ? maxAge : '';
    const [, amount, unit = ''] = FileOptions.duration.exec(text) ?? [];

    if (amount === undefined) {
      throw new InvalidSendFileError('option "maxAge"', 'milliseconds, or a text such as "1d"');
    }

    const name = unit.toLowerCase();

    return /^m(?:s|illi)/.test(name)
      ? Number(amount)
      : Number(amount) * (FileOptions.unitMs[name.charAt(0)] ?? 1);
  }
}
