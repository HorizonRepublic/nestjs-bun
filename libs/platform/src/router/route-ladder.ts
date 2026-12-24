import type { LadderRung, RungParams } from '../types/router.ts';

/**
 * The fixed Bun.serve routes that hand every request to the route table.
 *
 * Why: Bun.serve matches routes on the raw target but gives handlers a URL with
 * dot segments resolved and "\" turned into "/"; NodeAdapter routes the raw target.
 *
 * - "/:p1/:p2": two raw segments, decoded ("/a/%2e%2e" gives "a" and "..")
 * - "/:p1/:p2/": the same with a final "/"
 * - "/:p1//:p2": the same around one empty segment, as of a URL in a path ("/proxy/https://x")
 * - fetch: other empty segments, or more segments than the deepest rung
 */
export abstract class RouteLadder {
  /** Deepest path served by default; each depth costs at least two Bun.serve routes. */
  public static readonly defaultMaxPathSegments = 32;

  /** Bun 1.5.0 mismatches a route of more params: a deeper path lands on the last rung. */
  public static readonly highestMaxPathSegments = 99;

  /** Deepest path that may have an empty segment; each depth costs a route for every place of it. */
  private static readonly maxGapSegments = 16;

  private static readonly separator = '/';
  private static readonly percent = '%';
  private static readonly paramStart = ':';
  private static readonly namePrefix = 'p';

  /** "/" and, for each depth up to maxSegments, a rung and its "/" twin, also around an empty segment. */
  public static listRungs(maxSegments: number): LadderRung[] {
    const all = Array.from(
      { length: maxSegments },
      (_item, index) => `${RouteLadder.namePrefix}${index + 1}`,
    );

    return Array.from({ length: maxSegments + 1 }, (_item, depth) =>
      RouteLadder.listDepth(all.slice(0, depth)),
    ).flat();
  }

  private static listDepth(names: readonly string[]): LadderRung[] {
    const rungs: LadderRung[] = [];

    // Never the first: a redirect to "//evil.example" would leave the site
    const gaps =
      names.length > RouteLadder.maxGapSegments ? [] : names.map((_name, index) => index + 1);

    for (const gap of [null, ...gaps]) {
      // Without a segment after it, the empty one is the final "/" of the other rung
      if (gap !== names.length) rungs.push(RouteLadder.build(names, gap, false));

      rungs.push(RouteLadder.build(names, gap, true));
    }

    return rungs.filter(({ path }) => path !== '');
  }

  private static build(
    names: readonly string[],
    gap: number | null,
    endsWithSlash: boolean,
  ): LadderRung {
    const segments = names.map((name) => `${RouteLadder.paramStart}${name}`);

    if (gap !== null) segments.splice(gap, 0, '');
    if (endsWithSlash) segments.push('');

    const path = segments.map((segment) => `${RouteLadder.separator}${segment}`).join('');

    return { path, names, endsWithSlash, gap };
  }

  /** The rung Bun.serve would pick for a path, for requests that do not come through it. */
  public static matchPath(
    path: string,
    maxSegments: number,
  ): { readonly rung: LadderRung | null; readonly params: RungParams } {
    const segments = path.split(RouteLadder.separator).slice(1);
    const endsWithSlash = segments.at(-1) === '';

    if (endsWithSlash) segments.pop();

    const empty = segments.indexOf('', 1);
    const gap = empty === -1 ? null : empty;
    const limit = gap === null ? maxSegments : Math.min(maxSegments, RouteLadder.maxGapSegments);

    if (gap !== null) segments.splice(gap, 1);
    if (segments.length > limit || segments.includes('')) return { rung: null, params: {} };

    const names = segments.map((_segment, index) => `${RouteLadder.namePrefix}${index + 1}`);

    return {
      rung: { path, names, endsWithSlash, gap },
      params: Object.fromEntries(
        names.map((name, index) => [name, RouteLadder.decode(segments[index] ?? '')]),
      ),
    };
  }

  // As Bun.serve does; what cannot be decoded is refused later
  private static decode(segment: string): string {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }

  /** Whether the URL path, without its query, lost or changed a raw segment of the rung. */
  public static wasNormalized(path: string, rung: LadderRung, params: RungParams): boolean {
    const { gap, names } = rung;
    let start = 1;

    for (let index = 0; index < names.length; index++) {
      if (index === gap) start = RouteLadder.skipGap(path, start);

      const segment = params[names[index] ?? ''] ?? '';
      let end = path.indexOf(RouteLadder.separator, start);

      if (end === -1) end = path.length;

      if (!RouteLadder.holdsSegment(path, start, end, segment)) return true;

      start = end + 1;
    }

    if (names.length === gap) start = RouteLadder.skipGap(path, start);

    // The segments use up the path; the "/" twin leaves only its final "/"
    return start !== path.length + (rung.endsWithSlash ? 0 : 1);
  }

  // Past the end where the empty segment is gone, so nothing after it can match
  private static skipGap(path: string, start: number): number {
    return path.startsWith(RouteLadder.separator, start) ? start + 1 : path.length + 2;
  }

  // Bun.serve decodes the params, while the URL keeps the escapes it was sent with
  private static holdsSegment(path: string, start: number, end: number, segment: string): boolean {
    if (end - start === segment.length && path.startsWith(segment, start)) return true;

    const text = path.slice(start, end);

    return text.includes(RouteLadder.percent) && decodeURIComponent(text) === segment;
  }
}
