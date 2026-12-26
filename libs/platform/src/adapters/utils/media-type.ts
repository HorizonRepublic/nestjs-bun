import { ContentType } from '../../body-parser/content-type.ts';

/** Media types the adapter sends or recognises. */
export abstract class MediaType {
  private static readonly charsetParameter = '; charset=utf-8';

  public static readonly json = 'application/json';
  public static readonly jsonUtf8: string = `${MediaType.json}${MediaType.charsetParameter}`;
  public static readonly plainText: string = `text/plain${MediaType.charsetParameter}`;
  public static readonly html: string = `text/html${MediaType.charsetParameter}`;
  public static readonly octetStream = 'application/octet-stream';
  private static readonly binaryExtensions: ReadonlySet<string> = new Set(['bin', '.bin']);

  // Where Bun thinks of source code, knows nothing or has an older name than the "mime-types" package
  private static readonly otherTypes: ReadonlyMap<string, string> = new Map([
    ['ts', 'video/mp2t'],
    ['mts', 'video/mp2t'],
    ['m2t', 'video/mp2t'],
    ['m2ts', 'video/mp2t'],
    ['m4b', 'audio/mp4'],
    ['jxl', 'image/jxl'],
    ['jfif', 'image/jpeg'],
    ['bmp', 'image/bmp'],
    ['wav', 'audio/wav'],
    ['aac', 'audio/aac'],
    ['m4a', 'audio/mp4'],
    ['rtf', 'application/rtf'],
    ['sql', 'application/sql'],
    ['rar', 'application/vnd.rar'],
    ['ico', 'image/vnd.microsoft.icon'],
  ]);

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

    return MediaType.addCharset(MediaType.findByExtension(type) ?? MediaType.octetStream);
  }

  /** "html" or ".html" gives "text/html"; null for an extension Bun does not know. */
  public static findByExtension(extension: string): string | null {
    const other = MediaType.otherTypes.get(extension.replace(/^\./, '').toLowerCase());

    if (other !== undefined) return other;

    // Bun types a file by its name alone, so none has to exist
    const type = ContentType.readMediaType(Bun.file(`file.${extension}`).type);
    const isKnown = type !== MediaType.octetStream || MediaType.binaryExtensions.has(extension);

    return isKnown ? type : null;
  }

  /** Text goes out as UTF-8; a browser left to guess may read it as something else. */
  public static addCharset(contentType: string): string {
    return MediaType.textWithoutCharset.test(contentType)
      ? `${contentType}${MediaType.charsetParameter}`
      : contentType;
  }
}
