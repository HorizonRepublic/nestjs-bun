import { MediaType } from '../adapters/utils/media-type.ts';
import { OptionNames } from '../adapters/utils/option-names.ts';
import type { BunBodyParserOptions } from '../types/body-parser.ts';
import { BodyParser } from './body-parser.ts';
import { BodyReader } from './body-reader.ts';
import { Charset } from './charset.ts';

/** Gives application/octet-stream bodies as a Buffer. */
export class RawBodyParser extends BodyParser {
  private static readonly names = new OptionNames<BunBodyParserOptions>("useBodyParser('raw')", {
    limit: true,
    type: true,
    inflate: true,
  });

  public constructor(options: BunBodyParserOptions, keepsRawBody: boolean) {
    super(options, MediaType.octetStream, keepsRawBody);
    RawBodyParser.names.assertKnown(options);
  }

  // Bytes have no charset, so none is refused
  public override readCharset(): string {
    return Charset.none;
  }

  public override parse(bytes: Uint8Array): Buffer {
    return BodyReader.viewAsBuffer(bytes);
  }
}
