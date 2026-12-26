import { OptionNames } from '../adapters/utils/option-names.ts';
import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import type { BunTextParserOptions } from '../types/body-parser.ts';
import { BodyParser } from './body-parser.ts';
import { Charset } from './charset.ts';
import { ContentType } from './content-type.ts';

/** Gives text/plain bodies as a string. */
export class TextBodyParser extends BodyParser {
  private static readonly names = new OptionNames<BunTextParserOptions>("useBodyParser('text')", {
    limit: true,
    type: true,
    inflate: true,
    defaultCharset: true,
  });

  private static readonly defaultType = 'text/plain';

  private readonly defaultCharset: string;

  public constructor(options: BunTextParserOptions, keepsRawBody: boolean) {
    super(options, TextBodyParser.defaultType, keepsRawBody);
    TextBodyParser.names.assertKnown(options);

    const { defaultCharset = Charset.utf8 } = options;

    // At startup, or every body without a charset would get a 415
    if (typeof defaultCharset !== 'string' || !Charset.isKnown(defaultCharset)) {
      throw new InvalidAdapterOptionError('defaultCharset', defaultCharset, 'a charset label');
    }

    this.defaultCharset = defaultCharset.toLowerCase();
  }

  public override readCharset(contentType: string): string {
    return ContentType.readCharset(contentType) ?? this.defaultCharset;
  }

  public override parse(body: Uint8Array | string, charset: string): string {
    return Charset.decode(body, charset);
  }
}
