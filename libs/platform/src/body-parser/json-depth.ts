/**
 * Finds JSON that is nested too deep, before anybody works with it.
 *
 * Why: from some 14,000 levels on JSON.stringify() of Bun takes seconds for a megabyte and holds up
 * every other client. Handlers and exception filters often send back what they have got.
 */
export abstract class JsonDepth {
  /** Far below what Bun becomes slow with, and far above what an application nests. */
  public static readonly most = 5000;

  public static readonly refusal = 'The JSON is nested too deep';

  private static readonly openers = ['[', '{'] as const;
  private static readonly quote = '"';

  private static readonly codes = {
    openBracket: 0x5b,
    closeBracket: 0x5d,
    openBrace: 0x7b,
    closeBrace: 0x7d,
    quote: 0x22,
    backslash: 0x5c,
  } as const;

  /** By the text, from where its JSON starts; one that is no JSON is for the parser to refuse. */
  public static isExceeded(text: string, start = 0): boolean {
    // Each level opens and closes, so most texts are too short to look at
    if (text.length - start < 2 * JsonDepth.most) return false;

    return JsonDepth.hasEnoughOpeners(text, start) && JsonDepth.isNested(text, start);
  }

  // Much faster than to follow every character, and enough for nearly all others
  private static hasEnoughOpeners(text: string, start: number): boolean {
    let found = 0;

    for (const opener of JsonDepth.openers) {
      let at = text.indexOf(opener, start);

      while (at !== -1) {
        if (++found > JsonDepth.most) return true;

        at = text.indexOf(opener, at + 1);
      }
    }

    return false;
  }

  private static isNested(text: string, start: number): boolean {
    const { codes, most } = JsonDepth;
    let depth = 0;

    for (let at = start; at < text.length; at++) {
      const code = text.charCodeAt(at);

      if (code === codes.quote) at = JsonDepth.findEndOfString(text, at);
      else if (code === codes.openBracket || code === codes.openBrace) depth++;
      else if (code === codes.closeBracket || code === codes.closeBrace) depth--;

      if (depth > most) return true;
    }

    return false;
  }

  private static findEndOfString(text: string, start: number): number {
    let end = text.indexOf(JsonDepth.quote, start + 1);

    while (end !== -1 && JsonDepth.isEscaped(text, end)) {
      end = text.indexOf(JsonDepth.quote, end + 1);
    }

    return end === -1 ? text.length : end;
  }

  private static isEscaped(text: string, at: number): boolean {
    let before = at - 1;

    while (text.charCodeAt(before) === JsonDepth.codes.backslash) before--;

    return (at - before) % 2 === 0;
  }
}
