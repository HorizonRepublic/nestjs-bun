import { HttpStatus } from '@nestjs/common';

import { MediaType } from '../adapters/utils/media-type.ts';
import { OptionNames } from '../adapters/utils/option-names.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import type { BunJsonParserOptions } from '../types/body-parser.ts';
import { BodyParser } from './body-parser.ts';
import { Charset } from './charset.ts';
import { ContentType } from './content-type.ts';
import { JsonDepth } from './json-depth.ts';
import { JsonGuard } from './json-guard.ts';

/** Parses application/json bodies as NodeAdapter does. */
export class JsonBodyParser extends BodyParser {
  private static readonly names = new OptionNames<BunJsonParserOptions>("useBodyParser('json')", {
    limit: true,
    type: true,
    inflate: true,
    strict: true,
    reviver: true,
  });

  private static readonly charsetPrefix = 'utf-';
  private static readonly notSpace = /[^ \t\n\r\uFEFF]/;

  private readonly isStrict: boolean;
  private readonly reviver: BunJsonParserOptions['reviver'];

  public constructor(options: BunJsonParserOptions, keepsRawBody: boolean) {
    super(options, MediaType.json, keepsRawBody);
    JsonBodyParser.names.assertKnown(options);

    this.isStrict = options.strict !== false;
    this.reviver = options.reviver;
  }

  public override readCharset(contentType: string): string {
    const charset = ContentType.readCharset(contentType) ?? Charset.utf8;

    if (!charset.startsWith(JsonBodyParser.charsetPrefix)) {
      throw Charset.buildUnsupportedError(charset);
    }

    return charset;
  }

  public override parse(body: Uint8Array | string, charset: string): unknown {
    const text = Charset.decode(body, charset);

    // An empty body is a common client mistake
    if (text === '') return {};

    if (this.isStrict) JsonBodyParser.assertObjectOrArray(text);
    if (JsonDepth.isExceeded(text)) throw JsonBodyParser.buildInvalidError(JsonDepth.refusal);

    const value = JsonBodyParser.parseJson(text);

    if (JsonGuard.isPoisoned(text, value)) {
      throw JsonBodyParser.buildInvalidError(JsonGuard.refusal);
    }

    // Only now: a reviver could hide "__proto__" from the check above
    return this.reviver === undefined ? value : JsonBodyParser.parseJson(text, this.reviver);
  }

  private static assertObjectOrArray(text: string): void {
    const first = JsonBodyParser.notSpace.exec(text)?.[0];

    if (first === '{' || first === '[') return;

    throw JsonBodyParser.buildInvalidError(
      first === undefined
        ? 'Unexpected end of JSON input'
        : 'The JSON body must be an object or an array',
    );
  }

  private static parseJson(text: string, reviver?: BunJsonParserOptions['reviver']): unknown {
    try {
      return JSON.parse(text, reviver);
    } catch (error) {
      // Bun's own error quotes the body, which must not reach a log as the cause
      const cause = error instanceof SyntaxError ? undefined : error;

      throw JsonBodyParser.buildInvalidError('The body is not valid JSON', cause);
    }
  }

  private static buildInvalidError(message: string, cause?: unknown): RequestBodyError {
    return new RequestBodyError(HttpStatus.BAD_REQUEST, message, {
      cause,
      type: RequestBodyError.types.invalid,
    });
  }
}
