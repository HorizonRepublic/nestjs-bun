import { constants } from 'node:buffer';
import {
  brotliDecompress,
  gunzip,
  inflate,
  constants as zlibConstants,
  zstdDecompress,
} from 'node:zlib';

import { HttpStatus } from '@nestjs/common';

import { RequestBodyError } from '../errors/request-body.error.ts';
import type { Decompress, ZstdResult } from '../types/body-parser.ts';
import { BodyReader } from './body-reader.ts';

/**
 * Decompresses request bodies, up to the limit of their parser.
 *
 * Why: a few bytes can stand for gigabytes; Bun's own functions know no limit.
 */
export abstract class BodyInflater {
  private static readonly identity = 'identity';

  // RFC 9659: 8 MB for HTTP; a body could ask for 128 MB otherwise, before the limit counts
  private static readonly zstdParams = { [zlibConstants.ZSTD_d_windowLogMax]: 23 };

  private static readonly formats: ReadonlyMap<string, Decompress> = new Map<string, Decompress>([
    ['gzip', gunzip],
    ['x-gzip', gunzip],
    ['deflate', inflate],
    ['br', brotliDecompress],
    [
      'zstd',
      (...args): void => {
        BodyInflater.readZstd(...args);
      },
    ],
  ]);

  private static readZstd(
    bytes: Uint8Array,
    options: Parameters<Decompress>[1],
    callback: Parameters<Decompress>[2],
  ): void {
    const settings = { ...options, params: BodyInflater.zstdParams, info: true };

    zstdDecompress(bytes, settings, (error, result: unknown) => {
      // It stops at a damaged frame after a good one, as if the body had ended there
      if (BodyInflater.isZstdResult(result) && result.engine.bytesWritten === bytes.length) {
        callback(null, result.buffer);
      } else {
        callback(error ?? new Error('Unknown bytes after a zstd frame'), Buffer.alloc(0));
      }
    });
  }

  // What the option "info" gives, which the types do not know
  private static isZstdResult(result: unknown): result is ZstdResult {
    return typeof result === 'object' && result !== null && 'engine' in result;
  }

  // DEFLATE makes a body larger by an eighth at most; the rest is room for its frame
  private static readonly worstGrowth = 9 / 8;
  private static readonly frameBytes = 64 * 1024;

  // Each may hold a window of 16 MB, so the bodies of many clients take turns;
  // shared by all applications, as they share the memory of the process
  private static readonly mostAtOnce = 4;
  private static active = 0;
  private static readonly waiting: (() => void)[] = [];

  /** Null for a plain body; throws a 415 for a format nobody here can read. */
  public static find(header: string | null, isAllowed: boolean): Decompress | null {
    if (header === null) return null;

    const encoding = header.toLowerCase();

    if (encoding === '' || encoding === BodyInflater.identity) return null;

    const decompress = isAllowed ? BodyInflater.formats.get(encoding) : undefined;

    if (decompress === undefined) {
      throw new RequestBodyError(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'content encoding unsupported',
        {
          type: RequestBodyError.types.encoding,
          details: { encoding },
        },
      );
    }

    return decompress;
  }

  /** The most bytes a body within the limit may take while compressed. */
  public static widenLimit(limit: number): number {
    return Math.ceil(limit * BodyInflater.worstGrowth) + BodyInflater.frameBytes;
  }

  /** Throws a 413 past the limit, and a 400 for bytes that are not of the format. */
  public static async inflate(
    body: Promise<Uint8Array>,
    decompress: Decompress,
    limit: number,
  ): Promise<Uint8Array> {
    const bytes = await body;

    await BodyInflater.takeTurn();

    try {
      return await BodyInflater.run(bytes, decompress, limit);
    } finally {
      BodyInflater.passTurn();
    }
  }

  private static async takeTurn(): Promise<void> {
    if (BodyInflater.active < BodyInflater.mostAtOnce) {
      BodyInflater.active++;

      return;
    }

    await new Promise<void>((resolve) => BodyInflater.waiting.push(resolve));
  }

  private static passTurn(): void {
    const next = BodyInflater.waiting.shift();

    if (next === undefined) BodyInflater.active--;
    else next();
  }

  private static run(
    bytes: Uint8Array,
    decompress: Decompress,
    limit: number,
  ): Promise<Uint8Array> {
    // zlib takes neither 0 nor Infinity
    const maxOutputLength = Math.min(Math.max(limit, 1), constants.MAX_LENGTH);

    return new Promise((resolve, reject) => {
      decompress(bytes, { maxOutputLength }, (error, result) => {
        if (error === null && result.length <= limit) resolve(result);
        else reject(BodyInflater.describe(error, limit));
      });
    });
  }

  private static describe(error: NodeJS.ErrnoException | null, limit: number): RequestBodyError {
    return error === null || error.code === 'ERR_BUFFER_TOO_LARGE'
      ? BodyReader.buildTooLargeError({ limit })
      : new RequestBodyError(HttpStatus.BAD_REQUEST, 'invalid compressed body', {
          cause: error,
          type: RequestBodyError.types.stream,
        });
  }
}
