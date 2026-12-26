import type { Token } from 'path-to-regexp';
import { parse, stringify, TokenData } from 'path-to-regexp';

import type { MountPath } from '../types/router.ts';

/** Route paths in Nest 12 syntax (path-to-regexp v8), parsed by the same parser Nest uses. */
export abstract class RoutePath {
  private static readonly separator = '/';
  private static readonly root: Token = { type: 'text', value: RoutePath.separator };
  private static readonly maxExpandedGroups = 6;
  private static readonly anyParamName = '_';

  /** Whether expand() may take the path apart; platform-node stops expanding past this many groups. */
  public static canExpand(path: string): boolean {
    return RoutePath.countGroups(parse(path).tokens) <= RoutePath.maxExpandedGroups;
  }

  /** The name of the wildcard in "*path" or "{*path}", where it is all there is; null for others. */
  public static findBareWildcard(path: string): string | null {
    const { tokens } = parse(path);
    const [token, ...others] = tokens[0]?.type === 'group' ? tokens[0].tokens : tokens;
    const isAlone = tokens.length === 1 && others.length === 0;

    return isAlone && token?.type === 'wildcard' ? token.name : null;
  }

  /** Whether a path begins with text or a param, but no "/"; a wildcard takes the first one itself. */
  public static lacksSlash(path: string): boolean {
    const [first] = parse(path).tokens;
    const isText = first?.type === 'text';

    return isText ? !first.value.startsWith(RoutePath.separator) : first?.type === 'param';
  }

  /** Every path a pattern stands for, optional groups expanded, one per shape; each starts with "/". */
  public static expand(path: string): TokenData[] {
    const variants = RoutePath.expandTokens(parse(path).tokens);
    const byShape = new Map<string, TokenData>();

    for (const tokens of variants) {
      const variant = new TokenData(RoutePath.withLeadingSlash(tokens), path);
      const shape = RoutePath.describeShape(variant);

      if (!byShape.has(shape)) byShape.set(shape, variant);
    }

    return [...byShape.values()];
  }

  /**
   * The same for middleware. Without a slash before it a wildcard takes the first one too, so what
   * is "*path" alone, also as "{cats/}*path" without its group, stands for "/" as well.
   */
  public static expandMount(path: string): MountPath[] {
    const byShape = new Map<string, MountPath>();

    const add = (tokens: Token[], wildcard: string | null): void => {
      const variant = new TokenData(RoutePath.withLeadingSlash(tokens), path);
      const shape = RoutePath.describeShape(variant);

      if (!byShape.has(shape)) byShape.set(shape, { variant, wildcard });
    };

    for (const tokens of RoutePath.expandTokens(parse(path).tokens)) {
      const [first, ...others] = tokens;
      const wildcard = first?.type === 'wildcard' && others.length === 0 ? first.name : null;

      add(tokens, wildcard);
      if (wildcard !== null) add([], wildcard);
    }

    return [...byShape.values()];
  }

  /** Segments of an expanded path after its leading "/"; "/" gives one empty one. */
  public static toSegments(path: TokenData): Token[][] {
    // The part before the first "/" is empty: expand() adds the leading slash
    const [, ...segments] = RoutePath.splitSegments(path.tokens);

    return segments;
  }

  /** Whether an expanded path other than "/" ends with "/", as "/admin/" of "/admin/{*path}". */
  public static endsWithSlash(path: TokenData): boolean {
    const segments = RoutePath.toSegments(path);

    return segments.length > 1 && segments.at(-1)?.length === 0;
  }

  /** Whether a request can reach an expanded path: no empty segment and at most maxSegments. */
  public static isReachable(path: TokenData, maxSegments: number): boolean {
    const segments = RoutePath.toSegments(RoutePath.trimSlash(path));
    const isRoot = segments.length <= 1;

    return (
      isRoot || (segments.length <= maxSegments && segments.every((segment) => segment.length > 0))
    );
  }

  /** A path as it is registered, without the slashes at its end; "/" gives "". */
  public static cutFinalSlashes(path: string): string {
    let end = path.length;

    while (path.endsWith(RoutePath.separator, end)) end--;

    return path.slice(0, end);
  }

  /** Whether all forms of a path end with a "/" of its last group, as "/a/{:id/}". */
  public static endsWithSlashedGroup(variants: readonly TokenData[]): boolean {
    return variants.every(
      (variant) => variant.originalPath?.endsWith('}') === true && RoutePath.endsWithSlash(variant),
    );
  }

  /** What a path is without any of its optional groups: "/a" of "/a{/:b}". */
  public static cutGroups(path: string): string {
    let depth = 0;
    let rest = '';

    for (const character of path) {
      if (character === '{') depth++;
      else if (character === '}') depth--;
      else if (depth === 0) rest += character;
    }

    return rest;
  }

  /** An expanded path without its final "/": "/admin/" gives "/admin". */
  public static trimSlash(path: TokenData): TokenData {
    const last = path.tokens.at(-1);

    if (last?.type !== 'text' || !last.value.endsWith(RoutePath.separator)) return path;

    const tokens = path.tokens.slice(0, -1);
    const value = last.value.slice(0, -RoutePath.separator.length);

    if (value !== '') tokens.push({ type: 'text', value });

    return new TokenData(tokens, path.originalPath);
  }

  /** Each path followed by "/" and a wildcard; one that ends with a wildcard already has it. */
  public static appendWildcard(paths: readonly TokenData[], name: string): TokenData[] {
    return paths
      .filter(({ tokens }) => tokens.at(-1)?.type !== 'wildcard')
      .map((path) => {
        const { tokens } = RoutePath.trimSlash(path);

        return new TokenData(
          [...tokens, RoutePath.root, { type: 'wildcard', name }],
          path.originalPath,
        );
      });
  }

  private static countGroups(tokens: Token[]): number {
    return tokens.reduce(
      (count, token) =>
        token.type === 'group' ? count + 1 + RoutePath.countGroups(token.tokens) : count,
      0,
    );
  }

  // Paths that differ only in parameter names match the same requests
  private static describeShape(path: TokenData): string {
    const tokens = path.tokens.map((token) =>
      token.type === 'param' || token.type === 'wildcard'
        ? { ...token, name: RoutePath.anyParamName }
        : token,
    );

    return stringify(new TokenData(tokens));
  }

  private static expandTokens(tokens: Token[]): Token[][] {
    let variants: Token[][] = [[]];

    for (const token of tokens) {
      if (token.type === 'group') {
        const inner = RoutePath.expandTokens(token.tokens);

        // With the group first, as platform-node registers them: of two variants with the same shape, the first names the parameters
        variants = variants.flatMap((variant) => [
          ...inner.map((tail) => variant.concat(tail)),
          variant,
        ]);
      } else {
        variants = variants.map((variant) => variant.concat(token));
      }
    }

    return variants;
  }

  // Nest passes some paths without the leading slash, such as "{*any}" of serve-static
  private static withLeadingSlash(tokens: Token[]): Token[] {
    const [first] = tokens;
    const startsWithSlash = first?.type === 'text' && first.value.startsWith(RoutePath.separator);

    return startsWithSlash ? tokens : [RoutePath.root, ...tokens];
  }

  // Text tokens may hold several segments; other tokens stay inside the current one
  private static splitSegments(tokens: Token[]): Token[][] {
    const segments: Token[][] = [[]];

    for (const token of tokens) {
      if (token.type !== 'text') {
        segments.at(-1)?.push(token);

        continue;
      }

      const [head = '', ...rest] = token.value.split(RoutePath.separator);

      RoutePath.pushText(segments.at(-1), head);

      for (const text of rest) {
        segments.push([]);
        RoutePath.pushText(segments.at(-1), text);
      }
    }

    return segments;
  }

  // Adjacent text joins one token, so "/files{.json}" gives the single segment "files.json"
  private static pushText(segment: Token[] | undefined, value: string): void {
    if (value === '' || segment === undefined) return;

    const last = segment.at(-1);

    if (last?.type === 'text') {
      segment[segment.length - 1] = { type: 'text', value: last.value + value };
    } else {
      segment.push({ type: 'text', value });
    }
  }
}
