/** What `busboy` calls with what it has found: a boundary, and the bytes before it. */
type FoundCallback = (
  isMatch: boolean,
  bytes: Buffer | undefined,
  start: number,
  end: number,
  isKept: boolean,
) => void;

/** The search that `busboy` 1 makes for itself, as far as it is taken over. */
interface KnownSearch {
  readonly _needle: Buffer;
  readonly _cb: FoundCallback;
  readonly _lookbehind: Buffer;
  readonly _lookbehindSize: number;
  readonly matches: number;
  readonly maxMatches: number;
}

/**
 * Finds the boundaries of a form for `busboy`, by which `multer` reads uploads.
 *
 * Why: everything else, such as limits and headers of parts, stays with these libraries.
 */
export class PartSearch {
  private static readonly property = '_bparser';
  private static readonly nothing: Buffer = Buffer.alloc(0);

  // The end of the last chunk, when a boundary may have begun there
  private rest: Buffer;

  public readonly maxMatches: number = Number.POSITIVE_INFINITY;

  private constructor(
    private readonly boundary: Buffer,
    private readonly report: FoundCallback,
    rest: Buffer,
    public matches: number,
  ) {
    this.rest = rest;
  }

  /** Does nothing for any other stream, or for a `busboy` that is not as we know it. */
  public static improve(target: object): void {
    const search: unknown = Reflect.get(target, PartSearch.property);

    if (!PartSearch.isKnown(search)) return;

    const { _needle: boundary, _cb: report, _lookbehind: rest, _lookbehindSize: size } = search;

    Reflect.set(
      target,
      PartSearch.property,
      new PartSearch(boundary, report, Buffer.from(rest.subarray(0, size)), search.matches),
    );
  }

  private static isKnown(search: unknown): search is KnownSearch {
    if (typeof search !== 'object' || search === null || search instanceof PartSearch) return false;

    const known: Partial<KnownSearch> = search;
    const { _needle: boundary, _cb: report, _lookbehind: rest, _lookbehindSize: size } = known;

    return (
      PartSearch.isUsual(boundary) &&
      typeof report === 'function' &&
      Buffer.isBuffer(rest) &&
      typeof size === 'number' &&
      typeof known.matches === 'number' &&
      known.maxMatches === Number.POSITIVE_INFINITY
    );
  }

  // All that busboy looks for: a line feed is not allowed within
  private static isUsual(boundary: unknown): boolean {
    return Buffer.isBuffer(boundary) && boundary.lastIndexOf(boundary[0] ?? 0) === 0;
  }

  public push(chunk: Buffer, position = 0): number {
    const { length } = chunk;
    let start = this.rest.length > 0 ? this.joinRest(chunk, position) : position;

    while (start < length) {
      const found = chunk.indexOf(this.boundary, start);

      if (found === -1) {
        this.keepRest(chunk, start);

        return length;
      }

      this.announce(chunk, start, found);
      start = found + this.boundary.length;
    }

    return length;
  }

  /** Nothing follows: what looked like the begin of a boundary was none. */
  public destroy(): void {
    const { rest } = this;

    this.reset();

    if (rest.length > 0) this.report(false, rest, 0, rest.length, true);
  }

  public reset(): void {
    this.rest = PartSearch.nothing;
    this.matches = 0;
  }

  // Where to go on in the chunk, once it is clear what the rest of the last one was
  private joinRest(chunk: Buffer, position: number): number {
    const { rest, boundary } = this;
    const joined = Buffer.concat([rest, chunk.subarray(position, position + boundary.length - 1)]);
    const found = joined.indexOf(boundary);

    this.rest = PartSearch.nothing;

    if (found !== -1) {
      this.announce(joined, 0, found);

      return position + found + boundary.length - rest.length;
    }

    const begin = this.findBegin(joined, 0);

    // All of a short chunk is in it, and it is still open what it will be
    if (begin < rest.length) {
      this.rest = joined.subarray(begin);
      if (begin > 0) this.report(false, joined, 0, begin, true);

      return chunk.length;
    }

    this.report(false, rest, 0, rest.length, true);

    return position;
  }

  private keepRest(chunk: Buffer, start: number): void {
    const begin = this.findBegin(chunk, start);

    // A copy, as the chunk may be used again
    if (begin < chunk.length) this.rest = Buffer.from(chunk.subarray(begin));
    if (begin > start) this.report(false, chunk, start, begin, true);
  }

  // Where the bytes at the end could be the begin of a boundary, or the end when they cannot. Only
  // the last byte with which a boundary begins can be one, as there is no second in it
  private findBegin(bytes: Buffer, start: number): number {
    const { boundary } = this;
    const { length } = bytes;
    const tail = bytes.subarray(Math.max(start, length - boundary.length + 1));
    const offset = tail.lastIndexOf(boundary[0] ?? 0);

    if (offset === -1) return length;

    const candidate = tail.subarray(offset);

    return candidate.equals(boundary.subarray(0, candidate.length))
      ? length - candidate.length
      : length;
  }

  private announce(bytes: Buffer, start: number, end: number): void {
    this.matches++;

    if (end > start) this.report(true, bytes, start, end, true);
    else this.report(true, undefined, 0, 0, true);
  }
}
