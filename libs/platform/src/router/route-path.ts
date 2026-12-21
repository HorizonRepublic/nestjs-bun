import type { Token } from 'path-to-regexp';
import { parse, stringify, TokenData } from 'path-to-regexp';

/** Route paths in Nest 12 syntax (path-to-regexp v8), parsed by the same parser Nest uses. */
export abstract class RoutePath {
  private static readonly separator = '/';
  private static readonly root: Token = { type: 'text', value: RoutePath.separator };
  private static readonly maxExpandedGroups = 6;
  private static readonly anyParamName = '_';

  // What Bun.serve reads as a parameter name, and segment text it matches literally
  private static readonly nativeParamName = /^[A-Za-z_]\w*$/;
  private static readonly nativeSegmentText = /^[^:*?{}()+%]+$/;

  /** Whether expand() may take the path apart; platform-node stops expanding past this many groups. */
  public static canExpand(path: string): boolean {
    return RoutePath.countGroups(parse(path).tokens) <= RoutePath.maxExpandedGroups;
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

  /** Whether Bun.serve matches an expanded path as Nest does: literal and whole-segment parameter segments only. */
  public static isNative(path: TokenData): boolean {
    // The part before the first "/" is empty: expand() adds the leading slash
    const [, ...segments] = RoutePath.splitSegments(path.tokens);
    const isRoot = segments.length === 1 && segments[0]?.length === 0;

    return isRoot || segments.every((segment) => RoutePath.isNativeSegment(segment));
  }

  /** The pattern Bun.serve takes for a native path, such as "/users/:id". */
  public static toNative(path: TokenData): string {
    return stringify(path);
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

  /** An expanded path without its final "/": "/admin/" gives "/admin". */
  public static trimSlash(path: TokenData): TokenData {
    const last = path.tokens.at(-1);

    if (last?.type !== 'text' || !last.value.endsWith(RoutePath.separator)) return path;

    const tokens = path.tokens.slice(0, -1);
    const value = last.value.slice(0, -RoutePath.separator.length);

    if (value !== '') tokens.push({ type: 'text', value });

    return new TokenData(tokens, path.originalPath);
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

  private static isNativeSegment(segment: Token[]): boolean {
    const [token, ...others] = segment;

    if (token === undefined || others.length > 0) return false;

    if (token.type === 'text') return RoutePath.nativeSegmentText.test(token.value);

    return token.type === 'param' && RoutePath.nativeParamName.test(token.name);
  }
}
