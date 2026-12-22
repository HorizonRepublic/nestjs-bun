import type { BunTextParserOptions } from '../types/body-parser.ts';
import { BodyParser } from './body-parser.ts';
import { Charset } from './charset.ts';
import { ContentType } from './content-type.ts';

/** Gives text/plain bodies as a string. */
export class TextBodyParser extends BodyParser {
  private static readonly defaultType = 'text/plain';

  private readonly defaultCharset: string;

  public constructor(options: BunTextParserOptions, keepsRawBody: boolean) {
    super(options, TextBodyParser.defaultType, keepsRawBody);

    this.defaultCharset = (options.defaultCharset ?? Charset.utf8).toLowerCase();
  }

  public override readCharset(contentType: string): string {
    return ContentType.readCharset(contentType) ?? this.defaultCharset;
  }

  public override parse(bytes: Uint8Array, charset: string): string {
    return Charset.decode(bytes, charset);
  }
}
