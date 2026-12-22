import type { TokenData } from 'path-to-regexp';

import type { RouteTable } from '../router/route-table.ts';
import type { RouteHandler, RouteParams } from './route.ts';

/** A route as registered: its methods and the group-free paths it stands for. */
export interface Route {
  /** When it was added; the order next() goes through the routes. */
  readonly order: number;
  readonly methods: readonly string[];
  readonly variants: readonly TokenData[];
  readonly handler: RouteHandler;
}

/** A route with paths that end with "/", which a table of its own matches without it. */
export interface BareRoute {
  readonly route: Route;
  readonly table: RouteTable;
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

  /** Where it is stored, shared with routes that differ only in methods or param names. */
  readonly slots: MethodSlots;
}

/** What a lookup found: the handler and its decoded parameters. */
export interface RouteMatch {
  readonly handler: RouteHandler;
  readonly params: RouteParams;
  readonly entry: RouteEntry;
}

/** What answers a request first; without an entry it is no route, so next() has none to try. */
export interface FirstHandler {
  readonly handler: RouteHandler;
  readonly params: RouteParams;
  readonly entry: RouteEntry | null;

  /** A path nobody can decode is refused before middleware reads it. */
  readonly skipsMiddleware?: true;

  /** Bun may have rewritten "/a/../admin" unseen: a 404 even when middleware changes the URL. */
  readonly isRefused?: true;
}

/** The first route of one path by request method. */
export type MethodSlots = Map<string, RouteEntry>;

/** One way to read the path of a middleware, as its optional groups give several. */
export interface PathWay {
  readonly table: RouteTable;

  /** Ends with "/", which a request must then have too. */
  readonly needsSlash: boolean;

  /** The parameter that holds what follows the mount path. */
  readonly subPathName: string;
}

/** What a middleware path took of a request path. */
export interface PathMatch {
  readonly params: RouteParams;

  /** Where the mount path ends, 0 for a path without its sub-paths. */
  readonly mountEnd: number;
}

/**
 * What a param left empty means ("/p-" for "/p-:id").
 *
 * - EndLookup: the request is a miss, as on NodeAdapter
 * - Refuse: this path does not match, as in path-to-regexp
 */
export const EmptyParams = { EndLookup: 0, Refuse: 1 } as const;

export type EmptyParams = (typeof EmptyParams)[keyof typeof EmptyParams];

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
}

/** The segments a rung matched, as Bun.serve decoded them from the raw target. */
export type RungParams = Readonly<Record<string, string>>;
