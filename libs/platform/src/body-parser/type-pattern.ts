import { MediaType } from '../adapters/utils/media-type.ts';
import { TypeMatch } from '../adapters/utils/type-match.ts';
import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { ContentType } from './content-type.ts';

/**
 * Matches media types against patterns, as the type-is package does.
 *
 * - "text/csv": this type
 * - "text/*": any subtype
 * - "+json": any type with this suffix
 * - "csv": the type of this file extension
 * - "urlencoded", "multipart": forms
 */
export abstract class TypePattern {
  private static readonly separator = '/';
  private static readonly any = '*';
  private static readonly suffixStart = '+';

  // The extension whose type Bun also gives to every unknown one
  private static readonly binaryExtension = 'bin';

  private static readonly forms: ReadonlyMap<string, string> = new Map([
    ['urlencoded', 'application/x-www-form-urlencoded'],
    ['multipart', 'multipart/*'],
  ]);

  public static normalize(type: unknown): string {
    if (typeof type !== 'string' || type === '') throw TypePattern.buildInvalidError(type);

    const name = type.toLowerCase();
    const pattern = TypePattern.forms.get(name) ?? name;

    if (pattern.startsWith(TypePattern.suffixStart)) return `*/*${pattern}`;
    if (pattern.includes(TypePattern.separator)) return pattern;

    const known = ContentType.readMediaType(MediaType.resolve(pattern));

    if (known === MediaType.octetStream && pattern !== TypePattern.binaryExtension) {
      throw TypePattern.buildInvalidError(type);
    }

    return known;
  }

  public static matches(pattern: string, mediaType: string): boolean {
    if (pattern === mediaType) return true;

    if (!TypeMatch.isValid(mediaType)) return false;

    const [type, subtype = ''] = pattern.split(TypePattern.separator, 2);
    const [actualType, actualSubtype = ''] = mediaType.split(TypePattern.separator, 2);

    if (type !== TypePattern.any && type !== actualType) return false;

    return subtype.startsWith(TypePattern.any)
      ? actualSubtype.endsWith(subtype.slice(TypePattern.any.length))
      : subtype === actualSubtype;
  }

  private static buildInvalidError(type: unknown): InvalidAdapterOptionError {
    return new InvalidAdapterOptionError(
      'type',
      type,
      'a media type, a known file extension, a list of them or a function',
    );
  }
}
