import { MediaType } from './media-type.ts';

/** Compares the type of a body with "json", "text/*" or "+json", as the type-is package does. */
export abstract class TypeMatch {
  private static readonly any = '*';
  private static readonly suffixStart = '+';
  private static readonly separator = '/';
  private static readonly parameterStart = ';';
  private static readonly valid =
    /^[a-z0-9][a-z0-9!#$&^_-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

  private static readonly aliases: ReadonlyMap<string, string> = new Map([
    ['urlencoded', 'application/x-www-form-urlencoded'],
    ['multipart', 'multipart/*'],
  ]);

  /** Whether it is "type/subtype", in lower case and without parameters. */
  public static isValid(type: string): boolean {
    return TypeMatch.valid.test(type);
  }

  /** The first type that fits, or the type of the body itself for one with a "*" or a "+". */
  public static find(contentType: string | undefined, types: readonly string[]): string | false {
    const [actual = ''] = (contentType ?? '')
      .toLowerCase()
      .split(TypeMatch.parameterStart, 1)
      .map((text) => text.trim());

    if (!TypeMatch.isValid(actual)) return false;
    if (types.length === 0) return actual;

    const found = types.find(
      (type) => typeof type === 'string' && TypeMatch.fits(TypeMatch.expand(type), actual),
    );

    if (found === undefined) return false;

    const isPattern = found.startsWith(TypeMatch.suffixStart) || found.includes(TypeMatch.any);

    return isPattern ? actual : found;
  }

  private static expand(type: string): string {
    const alias = TypeMatch.aliases.get(type);

    if (alias !== undefined) return alias;
    if (type.startsWith(TypeMatch.suffixStart)) return `*/*${type}`;

    return type.includes(TypeMatch.separator) ? type : (MediaType.findByExtension(type) ?? '');
  }

  private static fits(expected: string, actual: string): boolean {
    const [type, subtype, ...others] = expected.split(TypeMatch.separator);
    const [actualType, actualSubtype = ''] = actual.split(TypeMatch.separator);

    if (subtype === undefined || others.length > 0) return false;
    if (type !== TypeMatch.any && type !== actualType) return false;

    // "*+json" also fits "+json" alone, but not "json"
    if (subtype.startsWith(`${TypeMatch.any}${TypeMatch.suffixStart}`)) {
      return actualSubtype.endsWith(subtype.slice(1));
    }

    return subtype === TypeMatch.any || subtype === actualSubtype;
  }
}
