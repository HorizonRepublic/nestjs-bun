import { ContentType } from '../../body-parser/content-type.ts';

/** Media types the adapter sends or recognises. */
export abstract class MediaType {
  private static readonly charsetParameter = '; charset=utf-8';

  public static readonly json = 'application/json';
  public static readonly jsonUtf8: string = `${MediaType.json}${MediaType.charsetParameter}`;
  public static readonly plainText: string = `text/plain${MediaType.charsetParameter}`;
  public static readonly octetStream = 'application/octet-stream';

  private static readonly jsonSuffix = '+json';
  private static readonly subtypeSeparator = '/';

  // The types Express adds a charset to, when they name none
  private static readonly textWithoutCharset =
    /^(?:text\/|application\/(?:javascript|json)(?=\s*(?:;|$)))(?!.*;\s*charset\s*=)/i;

  public static isJson(contentType: string): boolean {
    const type = ContentType.readMediaType(contentType);

    return type.startsWith(MediaType.json) || type.endsWith(MediaType.jsonSuffix);
  }

  /** A media type with its charset, or the one of a file extension such as "html" or ".png". */
  public static resolve(type: string): string {
    if (type.includes(MediaType.subtypeSeparator)) return MediaType.addCharset(type);

    // Bun types a file by its name alone, so none has to exist
    const { type: known } = Bun.file(`file.${type}`);

    return MediaType.addCharset(ContentType.readMediaType(known));
  }

  /** Text goes out as UTF-8; a browser left to guess may read it as something else. */
  public static addCharset(contentType: string): string {
    return MediaType.textWithoutCharset.test(contentType)
      ? `${contentType}${MediaType.charsetParameter}`
      : contentType;
  }
}
