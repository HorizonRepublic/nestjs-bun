import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { BodyMatcher, BunBodyParserOptions } from '../types/body-parser.ts';
import { ByteSize } from './byte-size.ts';
import { TypePattern } from './type-pattern.ts';

/** One configured parser: which bodies it takes, up to what size, and how it reads them. */
export abstract class BodyParser {
  /** 100 kB, the default of every Nest platform. */
  public static readonly defaultLimit: number = 100 * 1024;

  // NodeAdapter has these; ignored in silence, they could leave a hole
  private static readonly unsupportedOptions = [
    'verify',
    'onProtoPoisoning',
    'onConstructorPoisoning',
  ] as const;

  public readonly limit: number;

  /** The function given as "type", which has to see each request. */
  public readonly matcher: BodyMatcher | null;
  private readonly patterns: readonly string[];

  /** Whether it takes compressed bodies. */
  public readonly inflates: boolean;

  protected constructor(
    options: BunBodyParserOptions,
    defaultType: string,
    public readonly keepsRawBody: boolean,
  ) {
    const unsupported = BodyParser.unsupportedOptions.find(
      (name) => Reflect.get(options, name) !== undefined,
    );

    if (unsupported !== undefined) {
      throw new UnsupportedFeatureError(`Option "${unsupported}" of useBodyParser()`);
    }

    const { limit = BodyParser.defaultLimit, type = defaultType, inflate = true } = options;

    BodyParser.assertSwitch('inflate', inflate);
    this.inflates = inflate;

    this.limit = ByteSize.parse('limit', limit);
    this.matcher = typeof type === 'function' ? type : null;

    this.patterns =
      typeof type === 'function' ? [] : [type].flat().map((item) => TypePattern.normalize(item));
  }

  // Without types, "false" as a text would turn the option on
  protected static assertSwitch(name: string, value: unknown): asserts value is boolean {
    if (typeof value !== 'boolean') {
      throw new InvalidAdapterOptionError(name, value, 'true or false');
    }
  }

  public takes(mediaType: string): boolean {
    return this.patterns.some((pattern) => TypePattern.matches(pattern, mediaType));
  }

  /** The charset to decode with; throws a 415 for one this parser refuses. */
  public abstract readCharset(contentType: string): string;

  public abstract parse(body: Uint8Array | string, charset: string): unknown;
}
