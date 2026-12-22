import { ContentType } from '../../body-parser/content-type.ts';

/** Media types the adapter sends or recognises. */
export abstract class MediaType {
  public static readonly json = 'application/json';
  public static readonly plainText = 'text/plain; charset=utf-8';
  public static readonly octetStream = 'application/octet-stream';

  private static readonly jsonSuffix = '+json';
  private static readonly charsetParameter = '; charset=utf-8';

  // The types Express adds a charset to, when they name none
  private static readonly textWithoutCharset =
    /^(?:text\/|application\/(?:javascript|json)\b)(?!.*;\s*charset\s*=)/i;

  public static isJson(contentType: string): boolean {
    const type = ContentType.readMediaType(contentType);

    return type.startsWith(MediaType.json) || type.endsWith(MediaType.jsonSuffix);
  }

  /** Text goes out as UTF-8; a browser left to guess may read it as something else. */
  public static addCharset(contentType: string): string {
    return MediaType.textWithoutCharset.test(contentType)
      ? `${contentType}${MediaType.charsetParameter}`
      : contentType;
  }
}
