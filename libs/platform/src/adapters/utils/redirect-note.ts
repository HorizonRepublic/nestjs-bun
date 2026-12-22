import type { AcceptedType, AcceptRange, RedirectNoteContent } from '../../types/response.ts';
import { MediaType } from './media-type.ts';
import { Reply } from './reply.ts';

/** The note Express sends with a redirect, as text or HTML by the Accept header. */
export abstract class RedirectNote {
  private static readonly anyType = '*/*';
  private static readonly anyText = 'text/*';
  private static readonly html = 'text/html';
  private static readonly plain = 'text/plain';

  // Text first: it wins when the client likes both the same
  private static readonly offers = [RedirectNote.plain, RedirectNote.html] as const;

  private static readonly rangeSeparator = ',';
  private static readonly parameterSeparator = ';';
  private static readonly qualityName = 'q=';

  /** Null when the client accepts neither text nor HTML. */
  public static build(
    statusCode: number,
    location: string,
    accept: string | undefined,
  ): RedirectNoteContent | null {
    const type = RedirectNote.pickType(accept);

    if (type === null) return null;

    const status = Reply.nameStatus(statusCode);
    const contentType = MediaType.addCharset(type);

    if (type === RedirectNote.plain) {
      return { contentType, body: `${status}. Redirecting to ${location}` };
    }

    const head = `<head><title>${status}</title></head>`;
    const text = `${status}. Redirecting to ${Bun.escapeHTML(location)}`;

    return { contentType, body: `<!DOCTYPE html>${head}<body><p>${text}</p></body>` };
  }

  private static pickType(accept: string | undefined): string | null {
    if (accept === undefined || accept === '') return RedirectNote.plain;

    const ranges = accept
      .split(RedirectNote.rangeSeparator)
      .map((range, order) => RedirectNote.parseRange(range, order));

    const accepted = RedirectNote.offers
      .flatMap((type) => RedirectNote.findBest(type, ranges))
      .filter((match) => match.quality > 0);

    accepted.sort(
      (a, b) => b.quality - a.quality || b.specificity - a.specificity || a.order - b.order,
    );

    return accepted[0]?.type ?? null;
  }

  private static parseRange(range: string, order: number): AcceptRange {
    const [type = '', ...parameters] = range
      .toLowerCase()
      .split(RedirectNote.parameterSeparator)
      .map((part) => part.trim());

    const quality = parameters.find((part) => part.startsWith(RedirectNote.qualityName));

    const value =
      quality === undefined ? 1 : Number(quality.slice(RedirectNote.qualityName.length));

    return { type, quality: Number.isNaN(value) ? 0 : value, order };
  }

  // The most specific entry decides, even when a wildcard has a higher quality
  private static findBest(type: string, ranges: readonly AcceptRange[]): AcceptedType[] {
    // From the least to the most specific
    const patterns = [RedirectNote.anyType, RedirectNote.anyText, type];

    const matches = ranges
      .map((range) => ({ ...range, type, specificity: patterns.indexOf(range.type) }))
      .filter(({ specificity }) => specificity !== -1);

    matches.sort((a, b) => b.specificity - a.specificity || b.quality - a.quality);

    return matches.slice(0, 1);
  }
}
