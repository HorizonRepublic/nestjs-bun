import { MalformedPathError } from '../errors/malformed-path.error.ts';

/** Decodes request paths in the forms the router of platform-node compares. */
export abstract class PathDecoder {
  /** "%" as a path spells it. */
  public static readonly encodedPercent = '%25';

  // "%25" as it must reach decodeURI() to come out as "%25"
  private static readonly protectedPercent = '%2525';

  // What decodeKeepingReserved() leaves escaped, but for "/"
  private static readonly reservedEscapes = /%(?:2[3-6bc]|3[abdf]|40)/gi;

  public static decodeEscaped(this: void, text: string): string {
    try {
      return decodeURIComponent(text);
    } catch (error) {
      // NodeAdapter answers a path it cannot decode with 400, before it looks for a route
      throw new MalformedPathError(error);
    }
  }

  /** decodeURI() with "%25" kept, as find-my-way builds its routing path. */
  public static decodeKeepingReserved(path: string): string {
    const protectedPath = path.replaceAll(PathDecoder.encodedPercent, PathDecoder.protectedPercent);

    try {
      return decodeURI(protectedPath);
    } catch (error) {
      throw new MalformedPathError(error);
    }
  }

  /** The above with all but "/" decoded, as text next to a param is compared. */
  public static decodeReserved(routingPath: string): string {
    return routingPath.replaceAll(PathDecoder.reservedEscapes, decodeURIComponent);
  }
}
