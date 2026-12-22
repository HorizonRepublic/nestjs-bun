import { HttpStatus } from '@nestjs/common';

import { QueryString } from '../adapters/utils/query.ts';
import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import type { BunUrlencodedParserOptions, FormParser } from '../types/body-parser.ts';
import { BodyParser } from './body-parser.ts';
import { Charset } from './charset.ts';
import { ContentType } from './content-type.ts';

/** Parses HTML forms: flat, or with the function the application gives. */
export class UrlencodedBodyParser extends BodyParser {
  private static readonly defaultType = 'application/x-www-form-urlencoded';
  private static readonly defaultParameterLimit = 1000;
  private static readonly separator = '&';
  private static readonly protoKey = '__proto__';
  private static readonly latin1Escape = /%(?:([89a-f][\da-f])|(?![\da-f]{2}))/gi;

  private readonly parameterLimit: number;
  private readonly defaultCharset: string;

  public constructor(
    options: BunUrlencodedParserOptions,
    keepsRawBody: boolean,
    private readonly parseForm: FormParser = UrlencodedBodyParser.parseFlat,
  ) {
    super(options, UrlencodedBodyParser.defaultType, keepsRawBody);

    const {
      extended = false,
      parameterLimit = UrlencodedBodyParser.defaultParameterLimit,
      defaultCharset = Charset.utf8,
    } = options;

    // Ignored in silence, it would leave "user[name]" keys flat
    if (extended) {
      throw new InvalidAdapterOptionError(
        'extended',
        extended,
        'a parser as the third argument of useBodyParser(), such as (text) => qs.parse(text)',
      );
    }

    if (typeof parameterLimit !== 'number' || !(parameterLimit >= 1)) {
      throw new InvalidAdapterOptionError('parameterLimit', parameterLimit, 'a number from 1');
    }

    if (!UrlencodedBodyParser.isFormCharset(defaultCharset)) {
      throw new InvalidAdapterOptionError(
        'defaultCharset',
        defaultCharset,
        '"utf-8" or "iso-8859-1"',
      );
    }

    this.parameterLimit = parameterLimit;
    this.defaultCharset = defaultCharset;
  }

  public override readCharset(contentType: string): string {
    const charset = ContentType.readCharset(contentType) ?? this.defaultCharset;

    if (!UrlencodedBodyParser.isFormCharset(charset)) throw Charset.buildUnsupportedError(charset);

    return charset;
  }

  public override parse(bytes: Uint8Array, charset: string): unknown {
    const text = Charset.decode(bytes, charset);

    this.assertParameterCount(text);

    return this.parseForm(
      charset === Charset.latin1 ? UrlencodedBodyParser.escapeAsUtf8(text) : text,
    );
  }

  private assertParameterCount(text: string): void {
    const { separator } = UrlencodedBodyParser;
    let count = 1;

    for (let at = text.indexOf(separator); at !== -1; at = text.indexOf(separator, at + 1)) {
      if (++count > this.parameterLimit) {
        throw new RequestBodyError(HttpStatus.PAYLOAD_TOO_LARGE, 'too many parameters');
      }
    }
  }

  private static parseFlat(this: void, text: string): Record<string, unknown> {
    const form = QueryString.parse(text);

    if (Object.hasOwn(form, UrlencodedBodyParser.protoKey)) {
      throw new RequestBodyError(
        HttpStatus.BAD_REQUEST,
        'Object contains forbidden prototype property',
      );
    }

    // A plain object, as NodeAdapter gives: handlers may call body.hasOwnProperty()
    return { ...form };
  }

  // "%E9" is a whole character in iso-8859-1, but parsers read escapes as UTF-8;
  // they would leave the whole value undecoded for a stray "%"
  private static escapeAsUtf8(text: string): string {
    return text.replace(UrlencodedBodyParser.latin1Escape, (escape, code?: string) =>
      encodeURIComponent(
        code === undefined ? escape : String.fromCharCode(Number.parseInt(code, 16)),
      ),
    );
  }

  private static isFormCharset(charset: string): boolean {
    return charset === Charset.utf8 || charset === Charset.latin1;
  }
}
