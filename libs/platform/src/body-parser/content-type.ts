/**
 * Reads a Content-Type header by RFC 9110, as the content-type package does.
 */
export abstract class ContentType {
  private static readonly separator = ';';
  private static readonly listSeparator = ',';
  private static readonly equals = '=';
  private static readonly quote = '"';
  private static readonly escape = '\\';
  private static readonly escapedCharacter = /\\(.)/g;
  private static readonly charsetName = 'charset';

  /** The type without its parameters, in lower case. */
  public static readMediaType(header: string): string {
    const first = ContentType.takeFirst(header);
    const end = first.indexOf(ContentType.separator);

    return (end === -1 ? first : first.slice(0, end)).trim().toLowerCase();
  }

  /** The first charset parameter, in lower case; an empty one counts as none. */
  public static readCharset(value: string): string | undefined {
    const header = ContentType.takeFirst(value);
    let start = header.indexOf(ContentType.separator);

    while (start !== -1) {
      const equals = header.indexOf(ContentType.equals, start);

      if (equals === -1) return undefined;

      // Parameters without a "=" are skipped at once
      const nameStart = header.lastIndexOf(ContentType.separator, equals) + 1;
      const name = header.slice(nameStart, equals).trim().toLowerCase();
      const parameter = header.slice(equals + 1).trimStart();
      const isQuoted = parameter.startsWith(ContentType.quote);
      const quoteEnd = isQuoted ? ContentType.findClosingQuote(parameter, 0) : 0;

      if (quoteEnd === -1) return undefined;

      const end = parameter.indexOf(ContentType.separator, quoteEnd);

      if (name === ContentType.charsetName) {
        const text = isQuoted
          ? parameter.slice(1, quoteEnd).replace(ContentType.escapedCharacter, '$1')
          : parameter.slice(0, end === -1 ? undefined : end).trim();

        return text === '' ? undefined : text.toLowerCase();
      }

      start = end === -1 ? -1 : header.length - parameter.length + end;
    }

    return undefined;
  }

  // Bun joins repeated headers with ","; Node keeps the first one
  private static takeFirst(header: string): string {
    if (!header.includes(ContentType.listSeparator)) return header;

    for (let index = 0; index < header.length; index++) {
      if (header[index] === ContentType.listSeparator) return header.slice(0, index);

      if (header[index] === ContentType.quote) {
        index = ContentType.findClosingQuote(header, index);

        if (index === -1) return header;
      }
    }

    return header;
  }

  // A separator or an escaped quote inside a quoted value does not end it
  private static findClosingQuote(value: string, openedAt: number): number {
    for (let index = openedAt + 1; index < value.length; index++) {
      if (value[index] === ContentType.quote) return index;
      if (value[index] === ContentType.escape) index++;
    }

    return -1;
  }
}
