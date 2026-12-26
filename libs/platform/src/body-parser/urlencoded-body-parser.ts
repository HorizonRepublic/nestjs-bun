import { HttpStatus } from '@nestjs/common';

import { HttpErrors } from '../adapters/utils/http-errors.ts';
import { OptionNames } from '../adapters/utils/option-names.ts';
import { QueryString } from '../adapters/utils/query.ts';
import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { InvalidBodyError } from '../errors/invalid-body.error.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import type { BunUrlencodedParserOptions, FormParser } from '../types/body-parser.ts';
import { BodyParser } from './body-parser.ts';
import { Charset } from './charset.ts';
import { ContentType } from './content-type.ts';
import { JsonGuard } from './json-guard.ts';

/** Parses HTML forms: flat, or with the function the application gives. */
export class UrlencodedBodyParser extends BodyParser {
  private static readonly names = new OptionNames<BunUrlencodedParserOptions>(
    "useBodyParser('urlencoded')",
    {
      limit: true,
      type: true,
      inflate: true,
      extended: true,
      parser: true,
      parameterLimit: true,
      defaultCharset: true,
      charsetSentinel: true,
      interpretNumericEntities: true,
    },
  );

  private static readonly defaultType = 'application/x-www-form-urlencoded';
  private static readonly defaultParameterLimit = 1000;
  private static readonly separator = '&';

  // As of JSON.parse(), "strictDepth" and decodeURIComponent()
  private static readonly inputErrors = [SyntaxError, RangeError, URIError];
  private static readonly refusal = 'The body is not a valid form';
  private static readonly latin1Escape = /%(?:([89a-f][\da-f])|(?![\da-f]{2}))/gi;

  // What a browser makes of a check mark in each charset
  private static readonly sentinelStart = 'utf8=';
  private static readonly utf8Sentinel = 'utf8=%E2%9C%93';
  private static readonly latin1Sentinel = 'utf8=%26%2310003%3B';

  private static readonly numericEntity = /%26(?:%23|#)(\d+)(?:%3B|;)/gi;
  private static readonly highestCodePoint = 0x10_ffff;
  private static readonly surrogate = /^[\ud800-\udfff]$/;

  private readonly parseForm: FormParser;
  private readonly readsSentinel: boolean;
  private readonly readsEntities: boolean;
  private readonly parameterLimit: number;
  private readonly defaultCharset: string;

  public constructor(options: BunUrlencodedParserOptions, keepsRawBody: boolean) {
    super(options, UrlencodedBodyParser.defaultType, keepsRawBody);
    UrlencodedBodyParser.names.assertKnown(options);
    UrlencodedBodyParser.assertFlat(options.extended);

    const {
      parameterLimit = UrlencodedBodyParser.defaultParameterLimit,
      defaultCharset = Charset.utf8,
      charsetSentinel = false,
      interpretNumericEntities = false,
      parser = UrlencodedBodyParser.parseFlat,
    } = options;

    BodyParser.assertSwitch('charsetSentinel', charsetSentinel);
    BodyParser.assertSwitch('interpretNumericEntities', interpretNumericEntities);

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

    if (typeof parser !== 'function') {
      throw new InvalidAdapterOptionError('parser', parser, 'a function that takes the text');
    }

    // Called alone, so that no object of the options becomes its "this"
    this.parseForm = (text): unknown => parser(text);
    this.readsSentinel = charsetSentinel;
    this.readsEntities = interpretNumericEntities;
    this.parameterLimit = parameterLimit;
    this.defaultCharset = defaultCharset;
  }

  // Ignored in silence, it would leave "user[name]" keys flat
  private static assertFlat(extended: unknown): void {
    if (!extended) return;

    throw new InvalidAdapterOptionError(
      'extended',
      extended,
      'the option "parser" for nested forms, such as (text) => qs.parse(text)',
    );
  }

  public override readCharset(contentType: string): string {
    const charset = ContentType.readCharset(contentType) ?? this.defaultCharset;

    if (!UrlencodedBodyParser.isFormCharset(charset)) throw Charset.buildUnsupportedError(charset);

    return charset;
  }

  public override parse(body: Uint8Array | string, charset: string): unknown {
    const text = Charset.decode(body, charset);

    try {
      return this.parseText(text, charset);
    } catch (error) {
      // With the text as it came, not as it was made ready for the parser
      if (error instanceof InvalidBodyError) throw new InvalidBodyError(error.message, text);

      // Any other is a mistake in code, which has to be logged
      const isOfInput =
        UrlencodedBodyParser.inputErrors.some((type) => error instanceof type) &&
        !HttpErrors.isStatus(Reflect.get(Object(error), 'statusCode'));

      throw isOfInput ? new InvalidBodyError(UrlencodedBodyParser.refusal, text, error) : error;
    }
  }

  private parseText(text: string, charset: string): unknown {
    this.assertParameterCount(text);

    if (!this.readsSentinel) return this.parseAs(text, charset);

    const parts = text.split(UrlencodedBodyParser.separator);
    const at = parts.findIndex((part) => part.startsWith(UrlencodedBodyParser.sentinelStart));

    if (at === -1) return this.parseAs(text, charset);

    const [sentinel] = parts.splice(at, 1);

    return this.parseAs(
      parts.join(UrlencodedBodyParser.separator),
      UrlencodedBodyParser.readSentinel(sentinel) ?? charset,
    );
  }

  private parseAs(text: string, charset: string): unknown {
    if (charset !== Charset.latin1) return this.parseForm(text);

    const escaped = UrlencodedBodyParser.escapeAsUtf8(text);

    return this.parseForm(
      this.readsEntities ? UrlencodedBodyParser.readEntities(escaped) : escaped,
    );
  }

  private static readSentinel(sentinel: string | undefined): string | null {
    if (sentinel === UrlencodedBodyParser.utf8Sentinel) return Charset.utf8;

    return sentinel === UrlencodedBodyParser.latin1Sentinel ? Charset.latin1 : null;
  }

  private assertParameterCount(text: string): void {
    const { separator } = UrlencodedBodyParser;
    let count = 1;

    for (let at = text.indexOf(separator); at !== -1; at = text.indexOf(separator, at + 1)) {
      if (++count > this.parameterLimit) {
        throw new RequestBodyError(HttpStatus.PAYLOAD_TOO_LARGE, 'too many parameters', {
          type: RequestBodyError.types.parameters,
        });
      }
    }
  }

  private static parseFlat(this: void, text: string): Record<string, unknown> {
    const form = QueryString.parse(text);

    if (Object.hasOwn(form, JsonGuard.protoKey)) {
      throw new InvalidBodyError(JsonGuard.refusal, text);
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

  // In values alone, as qs does; escaped again, as an entity may stand for "&"
  private static readEntities(text: string): string {
    const { separator } = UrlencodedBodyParser;

    return text
      .split(separator)
      .map((part) => {
        const valueStart = part.indexOf('=') + 1;

        if (valueStart === 0) return part;

        const value = part
          .slice(valueStart)
          .replace(UrlencodedBodyParser.numericEntity, UrlencodedBodyParser.readEntity);

        return `${part.slice(0, valueStart)}${value}`;
      })
      .join(separator);
  }

  // Half of a pair of code units is no character, and could not be escaped
  private static readEntity(this: void, entity: string, digits: string): string {
    const code = Number(digits);

    if (code > UrlencodedBodyParser.highestCodePoint) return entity;

    const character = String.fromCodePoint(code);

    return UrlencodedBodyParser.surrogate.test(character) ? entity : encodeURIComponent(character);
  }

  private static isFormCharset(charset: string): boolean {
    return charset === Charset.utf8 || charset === Charset.latin1;
  }
}
