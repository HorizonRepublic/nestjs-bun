import { MalformedPathError } from '../errors/malformed-path.error.ts';

/**
 * The target of a request, taken apart from its URL.
 *
 * Why: one loop over the few characters is faster than a native search for each separator.
 */
export class RequestTarget {
  private static readonly slash = 47;
  private static readonly question = 63;
  private static readonly percent = 37;
  private static readonly hash = 35;
  private static readonly pathStart = '/';
  private static readonly fragmentStart = '#';
  private static readonly queryStart = '?';
  private static readonly escapeStart = '%';

  // No origin is shorter, and its own slashes come before
  private static readonly shortestOrigin = 'http://h'.length;

  // "text" is path and query, as sent
  private constructor(
    public readonly text: string,
    public readonly path: string,
    private readonly isPlain: boolean,
  ) {}

  /** Without a usable Host, Bun gives the target alone instead of a URL. */
  public static parse(url: string): RequestTarget {
    const start =
      url.charCodeAt(0) === RequestTarget.slash
        ? 0
        : url.indexOf(RequestTarget.pathStart, RequestTarget.shortestOrigin);

    let end = start;
    let isPlain = true;

    for (; end < url.length; end++) {
      const code = url.charCodeAt(end);

      if (code === RequestTarget.question) break;
      if (code === RequestTarget.percent || code === RequestTarget.hash) isPlain = false;
    }

    const text = url.slice(start);

    if (end === url.length) return new RequestTarget(text, text, isPlain);

    // A fragment is never part of a target, its query included
    const hasFragment = url.includes(RequestTarget.fragmentStart, end);

    return new RequestTarget(text, url.slice(start, end), isPlain && !hasFragment);
  }

  /** The path of a target or URL without its origin. */
  public static cutQuery(target: string): string {
    const queryStart = target.indexOf(RequestTarget.queryStart);

    return queryStart === -1 ? target : target.slice(0, queryStart);
  }

  /** Throws MalformedPathError for what NodeAdapter answers with 400. */
  public static refuseMalformed(target: string, path: string): void {
    // A fragment is never part of a request target, its query included
    if (target.includes(RequestTarget.fragmentStart)) throw new MalformedPathError(undefined);
    if (!path.includes(RequestTarget.escapeStart)) return;

    try {
      decodeURI(path);
    } catch (error) {
      throw new MalformedPathError(error);
    }
  }

  /** Whether a URL that code of the application may have changed still names one path. */
  public static isReadable(target: unknown): target is string {
    if (typeof target !== 'string') return false;

    try {
      RequestTarget.refuseMalformed(target, RequestTarget.cutQuery(target));

      return true;
    } catch {
      return false;
    }
  }

  /** Whether a path can be compared with others at all. */
  public static isDecodable(path: string): boolean {
    try {
      decodeURI(path);

      return true;
    } catch {
      return false;
    }
  }

  public assertDecodable(): void {
    if (!this.isPlain) RequestTarget.refuseMalformed(this.text, this.path);
  }
}
