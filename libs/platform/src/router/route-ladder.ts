import type { LadderRung, RungParams } from '../types/router.ts';

/**
 * The fixed Bun.serve routes that hand every request to the route table.
 *
 * Why: Bun.serve matches routes on the raw target but gives handlers a URL with
 * dot segments resolved and "\" turned into "/"; NodeAdapter routes the raw target.
 *
 * - "/:p1/:p2": two raw segments, decoded ("/a/%2e%2e" gives "a" and "..")
 * - "/:p1/:p2/": the same with a final "/"
 * - fetch: an empty segment or more segments than the deepest rung
 */
export abstract class RouteLadder {
  /** Deepest path served by default; each depth costs two Bun.serve routes. */
  public static readonly defaultMaxPathSegments = 32;

  /** Bun 1.5.0 mismatches a route of more params: a deeper path lands on the last rung. */
  public static readonly highestMaxPathSegments = 99;

  private static readonly separator = '/';
  private static readonly percent = '%';
  private static readonly paramStart = ':';
  private static readonly namePrefix = 'p';

  /** "/" and, for each depth up to maxSegments, a rung and its "/" twin. */
  public static listRungs(maxSegments: number): LadderRung[] {
    const rungs: LadderRung[] = [{ path: RouteLadder.separator, names: [], endsWithSlash: true }];

    const names: string[] = [];
    let path = '';

    for (let depth = 1; depth <= maxSegments; depth++) {
      const name = `${RouteLadder.namePrefix}${depth}`;

      names.push(name);
      path += `${RouteLadder.separator}${RouteLadder.paramStart}${name}`;

      rungs.push(
        { path, names: [...names], endsWithSlash: false },
        { path: `${path}${RouteLadder.separator}`, names: [...names], endsWithSlash: true },
      );
    }

    return rungs;
  }

  /** The rung Bun.serve would pick for a path, for requests that do not come through it. */
  public static matchPath(
    path: string,
    maxSegments: number,
  ): { readonly rung: LadderRung | null; readonly params: RungParams } {
    const segments = path.split(RouteLadder.separator).slice(1);
    const endsWithSlash = segments.at(-1) === '';

    if (endsWithSlash) segments.pop();
    if (segments.length > maxSegments || segments.includes('')) return { rung: null, params: {} };

    const names = segments.map((_segment, index) => `${RouteLadder.namePrefix}${index + 1}`);

    return {
      rung: { path, names, endsWithSlash },
      params: Object.fromEntries(names.map((name, index) => [name, segments[index] ?? ''])),
    };
  }

  /** Whether the URL path, without its query, lost or changed a raw segment of the rung. */
  public static wasNormalized(path: string, rung: LadderRung, params: RungParams): boolean {
    const { names } = rung;
    let start = 1;

    for (let index = 0; index < names.length; index++) {
      const segment = params[names[index] ?? ''] ?? '';
      let end = path.indexOf(RouteLadder.separator, start);

      if (end === -1) end = path.length;

      if (!RouteLadder.holdsSegment(path, start, end, segment)) return true;

      start = end + 1;
    }

    // The segments use up the path; the "/" twin leaves only its final "/"
    return start !== path.length + (rung.endsWithSlash ? 0 : 1);
  }

  // Bun.serve decodes the params, while the URL keeps the escapes it was sent with
  private static holdsSegment(path: string, start: number, end: number, segment: string): boolean {
    if (end - start === segment.length && path.startsWith(segment, start)) return true;

    const text = path.slice(start, end);

    return text.includes(RouteLadder.percent) && decodeURIComponent(text) === segment;
  }
}
