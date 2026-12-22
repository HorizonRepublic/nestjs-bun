import { MediaType } from '../adapters/utils/media-type.ts';
import type { BunBodyParserOptions } from '../types/body-parser.ts';
import { BodyParser } from './body-parser.ts';
import { BodyReader } from './body-reader.ts';
import { Charset } from './charset.ts';

/** Gives application/octet-stream bodies as a Buffer. */
export class RawBodyParser extends BodyParser {
  public constructor(options: BunBodyParserOptions, keepsRawBody: boolean) {
    super(options, MediaType.octetStream, keepsRawBody);
  }

  // Bytes have no charset, so none is refused
  public override readCharset(): string {
    return Charset.utf8;
  }

  public override parse(bytes: Uint8Array): Buffer {
    return BodyReader.viewAsBuffer(bytes);
  }
}
