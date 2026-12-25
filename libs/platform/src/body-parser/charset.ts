import { HttpStatus } from '@nestjs/common';

import { RequestBodyError } from '../errors/request-body.error.ts';
import { BodyReader } from './body-reader.ts';

/** Decodes body bytes; a leading byte order mark is dropped. */
export abstract class Charset {
  public static readonly utf8 = 'utf-8';
  public static readonly latin1 = 'iso-8859-1';

  /** Of a body that stays bytes: no charset, so nothing decodes it as text. */
  public static readonly none = '';

  // TextDecoder does not know "utf16" and takes "utf-16" for little endian
  private static readonly utf16: ReadonlySet<string> = new Set(['utf-16', 'utf16']);

  // TextDecoder reads these as windows-1252, NodeAdapter as they are
  private static readonly latin1Names: ReadonlySet<string> = new Set([
    Charset.latin1,
    'latin1',
    'us-ascii',
    'ascii',
  ]);

  private static readonly utf16BigEndian = 'utf-16be';
  private static readonly utf16LittleEndian = 'utf-16le';

  private static readonly utf16SampleBytes = 200;

  private static readonly utf8Decoder = new TextDecoder();

  /** Throws a 415 for a charset TextDecoder does not know. */
  public static decode(body: Uint8Array | string, charset: string): string {
    if (typeof body === 'string') return body;
    if (charset === Charset.utf8) return Charset.utf8Decoder.decode(body);
    if (Charset.latin1Names.has(charset)) return BodyReader.viewAsBuffer(body).toString('latin1');

    const label = Charset.utf16.has(charset) ? Charset.detectUtf16(body) : charset;

    return Charset.createDecoder(label).decode(body);
  }

  public static isKnown(charset: string): boolean {
    try {
      Charset.decode(new Uint8Array(), charset.toLowerCase());

      return true;
    } catch {
      return false;
    }
  }

  public static buildUnsupportedError(charset: string): RequestBodyError {
    return new RequestBodyError(
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      `unsupported charset "${charset.toUpperCase()}"`,
      { type: RequestBodyError.types.charset, details: { charset } },
    );
  }

  private static createDecoder(label: string): TextDecoder {
    try {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- any label may come in; an unknown one throws
      return new TextDecoder(label as Bun.Encoding);
    } catch {
      throw Charset.buildUnsupportedError(label);
    }
  }

  // The byte order mark decides, or else which byte of the first ASCII characters is zero
  private static detectUtf16(bytes: Uint8Array): string {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return Charset.utf16LittleEndian;
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return Charset.utf16BigEndian;

    const end = Math.min(bytes.length - 1, Charset.utf16SampleBytes);
    let balance = 0;

    for (let index = 0; index < end; index += 2) {
      balance += Number(bytes[index] === 0) - Number(bytes[index + 1] === 0);
    }

    return balance > 0 ? Charset.utf16BigEndian : Charset.utf16LittleEndian;
  }
}
