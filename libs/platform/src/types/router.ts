import type { TokenData } from 'path-to-regexp';

import type { LoosePattern } from '../router/loose-pattern.ts';
import type { RouteTable } from '../router/route-table.ts';
import type { RequestRoute } from './request.ts';
import type { RouteHandler, RouteParams } from './route.ts';

/** A route as registered: its methods and the group-free paths it stands for. */
export interface Route {
  /** When it was added; the order next() goes through the routes. */
  readonly order: number;
  readonly methods: readonly string[];

  /** What `request.route` gives, one object for every request. */
  readonly description: RequestRoute | undefined;
  readonly variants: readonly TokenData[];
  readonly handler: RouteHandler;
}

/** A route with paths that end with "/", which a table of its own matches without it. */
export interface BareRoute {
  readonly route: Route;
  readonly table: RouteTable;
}

/** A route that path-to-regexp matches, as the trie cannot. */
export interface LooseRoute {
  readonly entry: RouteEntry;
  readonly pattern: LoosePattern;
}

/** One path of a route in the table, with the param names it declares. */
export interface RouteEntry {
  readonly handler: RouteHandler;
  readonly paramNames: readonly string[];
  readonly endsWithWildcard: boolean;
  readonly route: Route;

  /** Text next to a param (":name.:ext") may leave it empty, which then ends the lookup. */
  readonly allowsEmpty: boolean;

  /** Lacks an optional group and has text next to a param, so a fuller path may fit too. */
  readonly isShortened: boolean;

  /**
   * The whole path, for a route whose optional groups can take the same segments in several ways,
   * as in "{/:lang}{/:page.:ext}": it decides about the params, as on NodeAdapter.
   */
  readonly ownPattern: LoosePattern | null;

  /** Where it is stored, shared with routes that differ only in methods or param names. */
  readonly slots: MethodSlots;
}

/** What a lookup found: the handler and its decoded parameters. */
export interface RouteMatch {
  readonly handler: RouteHandler;
  readonly params: RouteParams;
  readonly entry: RouteEntry;

  /** For a further handler of the same path, which sees what the one before did to them. */
  readonly keepsParams?: boolean;
}

/** What answers a request first; without an entry it is no route, so next() has none to try. */
export interface FirstHandler {
  readonly handler: RouteHandler;
  readonly params: RouteParams;
  readonly entry: RouteEntry | null;

  /** For a target that cannot be decoded, or that Bun changed ("/public/../admin"). */
  readonly skipsMiddleware?: true;
}

/** The first route of one path by request method. */
export type MethodSlots = Map<string, RouteEntry>;

/** A segment with escapes, in the two forms the router of platform-node compares. */
export interface EscapedSegment {
  /** Decoded but for "%25" and reserved characters, such as "%40". */
  readonly routing: string;
  readonly decoded: string;
}

/** One way to read the path of a middleware, as its optional groups give several. */
export interface PathWay {
  match(path: string): PathMatch | null;
}

/** One of the paths that the path of a middleware stands for. */
export interface MountPath {
  readonly variant: TokenData;

  /** The name of a wildcard that is all of it, and so takes the first "/" as an empty item. */
  readonly wildcard: string | null;
}

/** What a middleware path took of a request path. */
export interface PathMatch {
  readonly params: RouteParams;

  /** Where the mount path ends, 0 for a path without its sub-paths. */
  readonly mountEnd: number;
}

/**
 * What a table is for, which decides how it reads text next to params.
 *
 * - Routes: a param left empty ("/p-" for "/p-:id") ends the lookup, as on NodeAdapter
 * - OneRoute: such a path does not match, as in path-to-regexp
 * - Middleware: the same, and "%40" is also "@", so that no spelling passes a guard
 */
export const TableUse = { Routes: 0, OneRoute: 1, Middleware: 2 } as const;

export type TableUse = (typeof TableUse)[keyof typeof TableUse];

/** What a segment of a route path holds; Mixed is text and params (":name.:ext"). */
export const RouteStepKind = { Text: 0, Mixed: 1, Param: 2, Wildcard: 3 } as const;

export type RouteStepKind = (typeof RouteStepKind)[keyof typeof RouteStepKind];

/** One segment of a route path, as the route trie branches on it. */
export type RouteStep =
  | { readonly kind: typeof RouteStepKind.Text; readonly text: string }
  | { readonly kind: typeof RouteStepKind.Mixed; readonly texts: readonly string[] }
  | { readonly kind: typeof RouteStepKind.Param }
  | { readonly kind: typeof RouteStepKind.Wildcard };

/** A Bun.serve route of the ladder: its pattern and the names of its segments. */
export interface LadderRung {
  readonly path: string;
  readonly names: readonly string[];

  /** Matches only a path that ends with "/". */
  readonly endsWithSlash: boolean;

  /** How many segments come before the empty one ("/a//b"); null without one. */
  readonly gap: number | null;
}

/** The segments a rung matched, as Bun.serve decoded them from the raw target. */
export type RungParams = Readonly<Record<string, string>>;

/** The rung that takes a path, or none. */
export interface RungMatch {
  readonly rung: LadderRung | null;
  readonly params: RungParams;
}
