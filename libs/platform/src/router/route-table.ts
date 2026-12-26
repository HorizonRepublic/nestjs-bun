// oxlint-disable complexity, max-depth, max-lines-per-function -- the lookup stays one loop: helpers per step cost calls on every request
import type { TokenData } from 'path-to-regexp';

import { HttpMethod } from '../adapters/utils/http-method.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { RequestRoute } from '../types/request.ts';
import type { RouteHandler, RouteParams } from '../types/route.ts';
import type {
  BareRoute,
  EscapedSegment,
  LooseRoute,
  MethodSlots,
  Route,
  RouteEntry,
  RouteMatch,
  RouteStep,
} from '../types/router.ts';
import { RouteStepKind, TableUse } from '../types/router.ts';
import { LoosePattern } from './loose-pattern.ts';
import { MixedSegment } from './mixed-segment.ts';
import { PathDecoder } from './path-decoder.ts';
import { RouteNode } from './route-node.ts';
import { RoutePath } from './route-path.ts';
import { RoutePattern } from './route-pattern.ts';
import { StaticPathFilter } from './static-path-filter.ts';

/**
 * The JavaScript router, matching every route as NodeAdapter does.
 *
 * Why: Bun.serve cannot match in-segment params, wildcards, a trailing "/"
 * or encoded text the way Nest does.
 *
 * A lookup tries:
 * - the map of whole static paths
 * - a segment trie: static child, in-segment patterns, param, wildcard
 * - on a miss, the next way back, from a preallocated backtrack stack
 *
 * When that route calls next(), listRest() goes on with the others that match.
 */
export class RouteTable {
  // Each segment is a text, a param or a wildcard: "/a{/:id}", but not "/:name{.:ext}"
  private static readonly plainPath = /^(?:\/(?:[^/:*?(\\]*|[:*]\w+))+$/;

  // Without groups also "/:name.:ext" and "/user-:id", which the tree of find-my-way can hold
  private static readonly mixedPath =
    /^(?:\/[^/:*{}?(\\]*(?::\w+(?:[-.][^/:*{}?(\\]*)?)*(?:\*\w+)?)+$/;

  // Plain text to find-my-way as well, unlike "\\*", "\\?" and "\\("
  private static readonly escapedText = /\\[^*?(]/g;
  private static readonly anyText = ' ';

  // May end the name of a param
  private static readonly escapedDivider = /\\([-.])/g;

  // Those between whole segments: "/a{/:id}" and "/a/{:id}", but not "/:x{b}"
  private static readonly braces = /(?<=\/)\{|\{(?=\/)|\}(?=[/{}]|$)/g;

  /** What lookup() returns when only a too long param kept a route from matching. */
  public static readonly paramTooLong = 'param-too-long' as const;

  private static readonly slash = 47;
  private static readonly percentCode = 37;
  private static readonly separator = '/';
  private static readonly emptySegment = '//';
  private static readonly percent = '%';

  // matchSegment() results: no match, or a match held back by a too long param
  private static readonly noMatch = -1;
  private static readonly tooLong = -2;

  // Above the order of any route
  private static readonly anyOrder = Number.MAX_SAFE_INTEGER;

  // A param end marking a value already decoded into values, not sliced from the path
  private static readonly decodedValue = -1;

  private readonly root = new RouteNode();

  // Every route in registration order, the order next() goes through them
  private readonly routes: Route[] = [];

  // Routes that also end with "/" ("/admin/" of "/admin/{*path}"), which only such a path takes
  private readonly bareRoutes: BareRoute[] = [];

  // Routes that the trie cannot hold, tried once nothing in it matches: a wildcard before their end,
  // or a "/" at their end that is part of a group
  private readonly looseRoutes: LooseRoute[] = [];

  // All entries behind each slot, as a slot itself holds only the first per method
  private readonly entriesBySlots = new Map<MethodSlots, RouteEntry[]>();

  // Whether all entries behind the same slot name their params alike
  private readonly slotsWithOneName = new Map<MethodSlots, Map<string, boolean>>();

  // The paths of routes whose handlers share params with others of the same path
  private readonly sharedPaths = new Map<Route, string | null>();

  // Each route alone in a table, built once a next() first asks whether it matches
  private readonly soloTables = new Map<Route, RouteTable>();

  // Static paths, each also with a final "/"
  private readonly staticPaths = new Map<string, MethodSlots>();
  private readonly staticFilter = new StaticPathFilter();

  // Chains are linked on the first lookup after a change, as a later route can break one
  private chainsLinked = false;

  // In-segment children by their texts, so adding one never scans the siblings
  private readonly mixedByNode = new Map<RouteNode, Map<string, MixedSegment>>();

  // Sized on add to the deepest route, so a lookup never allocates while it walks
  private starts = new Int32Array(0);
  private ends = new Int32Array(0);

  // Whether a param segment held a "%", seen while lookup scanned it, so finish() skips a rescan
  private escapes = new Uint8Array(0);
  private values: string[] = [];
  private stackNodes: RouteNode[] = [];
  private stackPositions = new Int32Array(0);
  private stackCounts = new Int32Array(0);
  private stackStages = new Int32Array(0);

  /** find-my-way's default, as on platform-node, so both answer 414 alike. */
  public static readonly defaultMaxParamLength: number = 100;

  public constructor(
    public readonly maxParamLength: number = RouteTable.defaultMaxParamLength,
    private readonly use: TableUse = TableUse.Routes,
  ) {}

  public get isEmpty(): boolean {
    return this.routes.length === 0;
  }

  /** Adds a route by its expanded paths; one that shares a path runs once the first calls next(). */
  public add(
    methods: readonly string[],
    variants: readonly TokenData[],
    handler: RouteHandler,
    description?: RequestRoute,
  ): void {
    this.insert({ order: this.routes.length, methods, description, variants, handler }, variants);
  }

  /** Matches a request path without its query; null when no route does. */
  public lookup(method: string, path: string): RouteMatch | typeof RouteTable.paramTooLong | null {
    let found = this.search(method, path);

    if (found !== null && found !== RouteTable.paramTooLong) {
      const { entry } = found;

      if (entry.allowsEmpty && this.lacksParam(entry)) return this.matchFilled(method, path, entry);
    }

    const isMissed = found === null || found === RouteTable.paramTooLong;

    if (this.bareRoutes.length > 0 && path.charCodeAt(path.length - 1) === RouteTable.slash) {
      found = this.preferBare(method, path, found);
    }

    if (isMissed && this.looseRoutes.length > 0) found = this.preferLoose(method, path, found);
    if (found === null || found === RouteTable.paramTooLong) return found;
    if (found.entry.ownPattern !== null) return RouteTable.readWholeParams(path, found);

    const isFinal = !found.entry.isShortened || this.routes.length === 1;

    return isFinal ? found : this.readOwnParams(method, path, found);
  }

  // Next to a route that takes a final "/", the one registered first
  private preferLoose(
    method: string,
    path: string,
    found: RouteMatch | typeof RouteTable.paramTooLong | null,
  ): RouteMatch | typeof RouteTable.paramTooLong | null {
    if (found === null || found === RouteTable.paramTooLong) {
      return this.matchLoose(method, path, found);
    }

    const loose = this.matchLoose(method, path, null);
    const isMatch = loose !== null && loose !== RouteTable.paramTooLong;

    return isMatch && loose.entry.route.order < found.entry.route.order ? loose : found;
  }

  // In registration order, as on NodeAdapter
  private matchLoose(
    method: string,
    path: string,
    missed: typeof RouteTable.paramTooLong | null,
  ): RouteMatch | typeof RouteTable.paramTooLong | null {
    // Such routes are not compared with NodeAdapter for an empty segment, so none takes one
    if (path.includes(RouteTable.emptySegment)) return missed;

    let result = missed;

    for (const { entry, pattern } of this.looseRoutes) {
      if (!RouteTable.accepts(entry.route, method)) continue;

      const params = pattern.matchRoute(path);

      if (params === null) continue;

      const isTooLong = Object.values(params).some(
        (value) => typeof value === 'string' && value.length > this.maxParamLength,
      );

      if (!isTooLong) return { handler: entry.handler, params, entry };

      result = RouteTable.paramTooLong;
    }

    return result;
  }

  // By position, as a repeated name hides the empty one
  private lacksParam({ paramNames }: RouteEntry): boolean {
    for (let index = 0; index < paramNames.length; index++) {
      const end = this.ends[index];

      const isEmpty =
        end === RouteTable.decodedValue ? this.values[index] === '' : this.starts[index] === end;

      if (isEmpty) return true;
    }

    return false;
  }

  // A miss, not a less specific route, whose middleware may exclude such a path; only the
  // same routes may still match, without an optional group ("/.env" of "/:name{.:ext}")
  private matchFilled(
    method: string,
    path: string,
    { slots }: RouteEntry,
  ): RouteMatch | typeof RouteTable.paramTooLong | null {
    let missed: typeof RouteTable.paramTooLong | null = null;

    for (const entry of RouteTable.selectActive(this.entriesBySlots.get(slots) ?? [], method)) {
      const own = this.findSolo(entry.route).lookup(method, path);

      if (own === RouteTable.paramTooLong) {
        missed = own;
      } else if (own !== null) {
        return { handler: entry.handler, params: own.params, entry };
      }
    }

    return missed;
  }

  private static readWholeParams(path: string, found: RouteMatch): RouteMatch {
    const params = found.entry.ownPattern?.matchRoute(path) ?? found.params;

    return { ...found, params };
  }

  // Another route can rank "/:name.:ext" above the fuller "/:name.:locale.:ext" of the same route
  private readOwnParams(method: string, path: string, found: RouteMatch): RouteMatch {
    const own = this.findSolo(found.entry.route).lookup(method, path);

    return own === null || own === RouteTable.paramTooLong
      ? found
      : { ...found, params: own.params };
  }

  /** The other routes that match, in the order next() reaches them, as on NodeAdapter. */
  public *listRest(
    request: { readonly method: string },
    path: string,
    entry: RouteEntry,
    foundMethod: string = request.method,
  ): Generator<RouteMatch> {
    // First those behind the same slot, then every other one as registered
    const sharing = RouteTable.selectActive(
      this.entriesBySlots.get(entry.slots) ?? [],
      foundMethod,
    );

    const passed = new Set([entry.route]);

    const canShare = sharing.length > 1 && this.sharesNames(sharing, entry, foundMethod);
    let previous = canShare ? this.readSharedPath(entry.route) : null;

    for (const { route, allowsEmpty } of sharing) {
      if (passed.has(route)) continue;

      passed.add(route);

      // Handlers of one path pass on what they have done to its params, as with a list of handlers
      const shared = canShare ? this.readSharedPath(route) : null;
      const keepsParams = shared !== null && shared === previous;

      previous = shared;

      for (const match of this.matchSolo(route, foundMethod, path)) {
        // One left empty ("/.env" for "/:name.:ext") is not of the tree there either
        const isFilled = !allowsEmpty || !Object.values(match.params).includes('');

        yield keepsParams && isFilled ? { ...match, keepsParams } : match;
      }
    }

    // Read only now, as the handlers before may have changed it
    const { method } = request;

    for (const route of this.collectCandidates(path)) {
      if (!passed.has(route)) yield* this.matchSolo(route, method, path);
    }
  }

  // With other names for the same path NodeAdapter gives each handler params of its own
  private sharesNames(
    sharing: readonly RouteEntry[],
    { slots, paramNames }: RouteEntry,
    method: string,
  ): boolean {
    // By method, as other handlers may answer another one
    const byMethod = this.slotsWithOneName.get(slots) ?? new Map<string, boolean>();
    const known = byMethod.get(method);

    if (known !== undefined) return known;

    const isShared = sharing.every(
      (other) =>
        RouteTable.hasFinalSlash(other.route) || Bun.deepEquals(other.paramNames, paramNames),
    );

    this.slotsWithOneName.set(slots, byMethod.set(method, isShared));

    return isShared;
  }

  // Null where each handler reads its own: as on NodeAdapter a path that ends with "/", begins with
  // a wildcard, or that find-my-way cannot hold; here also one with a group within a segment
  private readSharedPath(route: Route): string | null {
    const known = this.sharedPaths.get(route);

    if (known !== undefined) return known;

    const path = RouteTable.readPath(route);

    const text = path
      .replaceAll(RouteTable.escapedDivider, '$1')
      .replaceAll(RouteTable.escapedText, RouteTable.anyText);

    const isPlain =
      RouteTable.mixedPath.test(text) ||
      RouteTable.plainPath.test(text.replaceAll(RouteTable.braces, ''));

    const canShare = isPlain && path.startsWith(RouteTable.separator);
    const shared = canShare && !RouteTable.hasFinalSlash(route) ? path : null;

    this.sharedPaths.set(route, shared);

    return shared;
  }

  private static hasFinalSlash(route: Route): boolean {
    const path = RouteTable.readPath(route);

    return path !== RouteTable.separator && path.endsWith(RouteTable.separator);
  }

  private static readPath({ variants }: Route): string {
    return variants[0]?.originalPath ?? '';
  }

  private *matchSolo(route: Route, method: string, path: string): Generator<RouteMatch> {
    const match = this.findSolo(route).lookup(method, path);

    if (match !== null && match !== RouteTable.paramTooLong) yield match;
  }

  // The routes that may match a path, in registration order; far fewer than all of them
  private collectCandidates(path: string): Route[] {
    const endsWithSlash = path.length > 1 && path.charCodeAt(path.length - 1) === RouteTable.slash;
    const length = endsWithSlash ? path.length - 1 : path.length;
    const bare = endsWithSlash ? this.bareRoutes.map(({ route }) => route) : [];
    const found = new Set([...bare, ...this.looseRoutes.map(({ entry }) => entry.route)]);

    this.collectBelow(this.root, path, length === 1 ? path.length + 1 : 1, length, found);

    return [...found].toSorted((one, other) => one.order - other.order);
  }

  private collectBelow(
    node: RouteNode,
    path: string,
    position: number,
    length: number,
    found: Set<Route>,
  ): void {
    if (position > length) {
      this.collectSlots(node.routes, found);

      return;
    }

    this.collectSlots(node.wildcard, found);

    const separator = path.indexOf(RouteTable.separator, position);
    const end = separator === -1 || separator > length ? length : separator;
    const text = path.slice(position, end);
    const isEscaped = text.includes(RouteTable.percent);

    const child =
      node.statics.get(text) ??
      (isEscaped ? node.statics.get(PathDecoder.decodeKeepingReserved(text)) : undefined);

    const escaped = isEscaped ? RouteTable.readEscaped(text) : null;

    const ways = node.mixed
      .filter((mixed) => this.matchSegment(mixed, path, position, end, 0, escaped) >= 0)
      .map(({ next }) => next);

    if (child !== undefined) ways.push(child);
    if (node.param !== null && text !== '') ways.push(node.param);

    for (const way of ways) this.collectBelow(way, path, end + 1, length, found);
  }

  private collectSlots(slots: MethodSlots | null, found: Set<Route>): void {
    if (slots === null) return;

    for (const { route } of this.entriesBySlots.get(slots) ?? []) found.add(route);
  }

  private search(method: string, path: string): RouteMatch | typeof RouteTable.paramTooLong | null {
    if (path.charCodeAt(0) !== RouteTable.slash) return null;

    const exact = this.staticFilter.mayHave(path)
      ? this.staticPaths.get(path)?.get(method)
      : undefined;

    if (exact !== undefined) {
      return { handler: exact.handler, params: Object.create(null), entry: exact };
    }

    if (!this.chainsLinked) this.linkChains();

    const { starts, ends, escapes, stackNodes, stackPositions, stackCounts, stackStages } = this;
    let length = path.length;

    // One trailing "/" is ignored, as find-my-way does for NodeAdapter
    if (length > 1 && path.charCodeAt(length - 1) === RouteTable.slash) length--;

    let node = this.root;
    let position = 1;
    let count = 0;
    let stage = 0;
    let depth = 0;
    let exceeded = false;

    for (;;) {
      if (position > length || length === 1) {
        const entry = node.routes?.get(method);

        if (entry !== undefined) return this.finish(entry, path, count);
      } else if (node.chainEnd !== null && node.followsChain(path, position, length)) {
        // A run of single static children matched at once; none of them is dynamic, so no frames
        position += node.chainText.length + 1;
        node = node.chainEnd;
        continue;
      } else {
        if (node.canDescend) {
          // One pass finds the segment end, hashes it for the static children and spots escapes
          let end = position;
          let hash = 0;
          let isEscaped = false;

          for (; end < length; end++) {
            const code = path.charCodeAt(end);

            if (code === RouteTable.slash) break;

            hash = RouteNode.hashStep(hash, code);
            isEscaped ||= code === RouteTable.percentCode;
          }

          // Stage 0: the static child, then in-segment patterns, then the param
          if (stage === 0) {
            stage = 1;

            let child = node.findStatic(path, position, end, RouteNode.spreadHash(hash));

            // Static text sent encoded, matched as platform-node's routing path decodes it
            if (child === undefined && isEscaped && node.keys.length > 0) {
              child = this.findEscaped(node, path.slice(position, end));
            }

            if (child !== undefined) {
              if (node.dynamic) {
                stackNodes[depth] = node;
                stackPositions[depth] = position;
                stackCounts[depth] = count;
                stackStages[depth] = 1;
                depth++;
              }

              node = child;
              position = end + 1;
              stage = 0;
              continue;
            }
          }

          let next: RouteNode | null = null;
          let found = -1;

          // Once per segment, however many siblings try it
          const escaped =
            isEscaped && stage <= node.mixed.length
              ? RouteTable.readEscaped(path.slice(position, end))
              : null;

          while (next === null && stage <= node.mixed.length) {
            const candidate = node.mixed[stage - 1];

            stage++;

            if (candidate === undefined) continue;

            found = this.matchSegment(candidate, path, position, end, count, escaped);

            if (found >= 0) {
              next = candidate.next;
            } else if (found === RouteTable.tooLong) {
              // As find-my-way has one tree per method, only a route of this method gives 414
              exceeded ||= candidate.next.methods.has(method);
            }
          }

          if (next === null && stage === node.mixed.length + 1) {
            stage++;

            const param = node.param;

            if (param !== null && end > position) {
              // Counted in decoded characters, as platform-node does; most params never decode
              const isTooLong =
                end - position > this.maxParamLength &&
                PathDecoder.decodeEscaped(path.slice(position, end)).length > this.maxParamLength;

              if (isTooLong) {
                exceeded ||= param.methods.has(method);
              } else {
                starts[count] = position;
                ends[count] = end;
                escapes[count] = isEscaped ? 1 : 0;
                found = count + 1;
                next = param;
              }
            }
          }

          if (next !== null) {
            stackNodes[depth] = node;
            stackPositions[depth] = position;
            stackCounts[depth] = count;
            stackStages[depth] = stage;
            depth++;
            node = next;
            position = end + 1;
            count = found;
            stage = 0;
            continue;
          }
        }

        const wildcard = node.wildcard?.get(method);

        // The wildcard takes the rest, a final "/" included
        if (wildcard !== undefined) {
          if (count === 0) return RouteTable.finishWildcard(wildcard, path, position);

          starts[count] = position;
          ends[count] = path.length;

          return this.finish(wildcard, path, count + 1);
        }
      }

      if (depth === 0) return exceeded ? RouteTable.paramTooLong : null;

      depth--;
      node = stackNodes[depth] ?? this.root;
      position = stackPositions[depth] ?? 1;
      count = stackCounts[depth] ?? 0;
      stage = stackStages[depth] ?? 0;
    }
  }

  // NodeAdapter gives "/admin/" to an earlier "/admin/{*path}" before "/admin" itself
  private preferBare(
    method: string,
    path: string,
    found: RouteMatch | typeof RouteTable.paramTooLong | null,
  ): RouteMatch | typeof RouteTable.paramTooLong | null {
    const isMatch = found !== null && found !== RouteTable.paramTooLong;
    const lastOrder = isMatch ? found.entry.route.order : RouteTable.anyOrder;
    const trimmed = path.slice(0, -1);

    // The table ignores one final "/", and "/a//" is not "/a/"
    if (this.use !== TableUse.Middleware && trimmed.endsWith(RouteTable.separator)) return found;

    for (const { route, table } of this.bareRoutes) {
      if (route.order > lastOrder) break;

      const match = table.search(method, trimmed);

      // A too long param there is one of the full path too, so found already tells it
      if (match !== null && match !== RouteTable.paramTooLong) return match;
    }

    return found;
  }

  private findSolo(route: Route): RouteTable {
    const known = this.soloTables.get(route);

    if (known !== undefined) return known;

    const table = new RouteTable(this.maxParamLength, TableUse.OneRoute);

    table.insert(route, route.variants);
    this.soloTables.set(route, table);

    return table;
  }

  private insert(route: Route, variants: readonly TokenData[]): void {
    const loose =
      variants.find((variant) => LoosePattern.isNeeded(variant)) ??
      (this.endsWithGroup(variants) ? variants[0] : undefined);

    if (loose !== undefined) {
      this.insertLoose(route, variants, loose);

      return;
    }

    const closed = variants.filter((variant) => !RoutePath.endsWithSlash(variant));

    const bare = variants
      .filter((variant) => RoutePath.endsWithSlash(variant))
      .map((variant) => RoutePath.trimSlash(variant));

    // Compiled first: a path that cannot be served throws before anything is stored
    const patterns = (closed.length > 0 ? closed : bare).map((variant) =>
      RoutePattern.compile(variant),
    );

    if (closed.length > 0 && bare.length > 0) {
      // One of middleware has to be as careful with escapes as this one
      const table = new RouteTable(
        this.maxParamLength,
        this.use === TableUse.Middleware ? this.use : TableUse.OneRoute,
      );

      table.insert(route, bare);
      this.bareRoutes.push({ route, table });
    }

    this.routes.push(route);
    this.chainsLinked = false;
    this.slotsWithOneName.clear();

    const [whole] = variants;
    const isAmbiguous = this.use !== TableUse.Middleware && RouteTable.isAmbiguous(patterns);
    const ownPattern = isAmbiguous && whole ? new LoosePattern(whole, false) : null;

    // The fullest path comes first, as RoutePath.expand() lists them
    for (const [index, pattern] of patterns.entries()) {
      const isShortened = index > 0 && pattern.hasMixedSegment;

      this.insertPattern(route, pattern, isShortened, isShortened ? ownPattern : null);
    }
  }

  // Whether a request may match two paths of a route: Node goes by the fullest, and so does the
  // middleware of the route, while the trie may rank a shorter one above it
  private static isAmbiguous(patterns: readonly RoutePattern[]): boolean {
    if (!patterns.some(({ hasMixedSegment }) => hasMixedSegment)) return false;

    return patterns.some((one, index) =>
      patterns.slice(index + 1).some((other) => one.mayOverlap(other)),
    );
  }

  // "/a/{:id/}" always ends with "/", so NodeAdapter tries it after the routes of its trie;
  // a "/" at the end of the whole path, as of "/a/", may be left out. A middleware asks TrieWay instead
  private endsWithGroup(variants: readonly TokenData[]): boolean {
    return this.use !== TableUse.Middleware && RoutePath.endsWithSlashedGroup(variants);
  }

  private insertLoose(route: Route, variants: readonly TokenData[], loose: TokenData): void {
    const ranked = variants.find((variant) => LoosePattern.isRanked(variant));

    // Behind the trie it would lose to routes it wins against on NodeAdapter
    if (ranked !== undefined) {
      throw new UnsupportedFeatureError(`Route path "${ranked.originalPath ?? ''}"`);
    }

    this.routes.push(route);

    this.looseRoutes.push({
      pattern: new LoosePattern(loose, false),
      entry: {
        handler: route.handler,
        paramNames: [],
        endsWithWildcard: false,
        allowsEmpty: false,
        route,
        isShortened: false,
        ownPattern: null,
        slots: new Map(),
      },
    });
  }

  private insertPattern(
    route: Route,
    pattern: RoutePattern,
    isShortened: boolean,
    ownPattern: LoosePattern | null,
  ): void {
    // HEAD is answered by the GET handler unless the path has its own HEAD handler
    const methods = new Set(route.methods);

    if (methods.has(HttpMethod.get)) methods.add(HttpMethod.head);

    this.grow(pattern.steps.length + pattern.paramNames.length);

    const slots = this.locate(pattern.steps, methods);
    const entries = this.entriesBySlots.get(slots) ?? [];

    entries.push({
      handler: route.handler,
      paramNames: pattern.paramNames,
      endsWithWildcard: pattern.endsWithWildcard,
      allowsEmpty: pattern.hasMixedSegment && this.use === TableUse.Routes,
      route,
      isShortened,
      ownPattern,
      slots,
    });

    this.entriesBySlots.set(slots, entries);

    for (const method of methods) {
      // The first route keeps a slot, except that a HEAD route takes HEAD from GET
      if (slots.has(method) && method !== HttpMethod.head) continue;

      const [first] = RouteTable.selectActive(entries, method);

      if (first !== undefined) slots.set(method, first);
    }

    if (pattern.staticPath !== null) this.publishStatic(pattern.staticPath, slots);
  }

  // The entries that answer a method; once a HEAD route is there, GET ones wait for next()
  private static selectActive(entries: readonly RouteEntry[], method: string): RouteEntry[] {
    const accepting = entries.filter(({ route }) => RouteTable.accepts(route, method));

    const hasHeadRoute =
      method === HttpMethod.head &&
      accepting.some(({ route }) => !route.methods.includes(HttpMethod.get));

    return hasHeadRoute
      ? accepting.filter(({ route }) => route.methods.includes(HttpMethod.head))
      : accepting;
  }

  private static accepts(route: Route, method: string): boolean {
    return (
      route.methods.includes(method) ||
      (method === HttpMethod.head && route.methods.includes(HttpMethod.get))
    );
  }

  private publishStatic(path: string, slots: MethodSlots): void {
    const paths = path === RouteTable.separator ? [path] : [path, `${path}${RouteTable.separator}`];

    for (const published of paths) {
      this.staticPaths.set(published, slots);
      this.staticFilter.add(published);
    }
  }

  private linkChains(): void {
    const pending = [this.root];

    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      node.linkChain();
      pending.push(...node.children, ...node.mixed.map((mixed) => mixed.next));

      if (node.param !== null) pending.push(node.param);
    }

    this.chainsLinked = true;
  }

  // Room for one frame per segment and one index pair per param of any route
  private grow(size: number): void {
    if (this.stackPositions.length >= size) return;

    this.starts = new Int32Array(size);
    this.ends = new Int32Array(size);
    this.escapes = new Uint8Array(size);
    this.values = Array.from({ length: size }, () => '');
    this.stackNodes = Array.from({ length: size }, () => this.root);
    this.stackPositions = new Int32Array(size);
    this.stackCounts = new Int32Array(size);
    this.stackStages = new Int32Array(size);
  }

  // Finds or creates the slots of a path; each node on the way learns the methods below it
  private locate(steps: readonly RouteStep[], methods: ReadonlySet<string>): MethodSlots {
    let node = this.root;

    for (const [index, step] of steps.entries()) {
      if (step.kind === RouteStepKind.Wildcard) {
        node.wildcard ??= new Map();
        node.dynamic = true;

        return node.wildcard;
      }

      node = this.descend(node, step, index === steps.length - 1);

      for (const method of methods) node.methods.add(method);
    }

    node.routes ??= new Map();

    return node.routes;
  }

  private descend(
    node: RouteNode,
    step: Exclude<RouteStep, { kind: typeof RouteStepKind.Wildcard }>,
    isLast: boolean,
  ): RouteNode {
    node.canDescend = true;

    if (step.kind === RouteStepKind.Mixed) return this.descendMixed(node, step.texts, isLast);

    if (step.kind === RouteStepKind.Param) {
      node.param ??= new RouteNode();
      node.dynamic = true;

      return node.param;
    }

    const existing = node.statics.get(step.text);

    if (existing !== undefined) return existing;

    const child = new RouteNode();

    node.addStatic(step.text, child);

    return child;
  }

  private descendMixed(node: RouteNode, texts: readonly string[], isLast: boolean): RouteNode {
    // No segment text holds "/", so it joins the texts unambiguously
    const text = texts.join(RouteTable.separator);
    const key = `${isLast}${text}`;
    const known = this.mixedByNode.get(node) ?? new Map<string, MixedSegment>();
    const existing = known.get(key);

    if (existing !== undefined) return existing.next;

    const order = known.get(`${!isLast}${text}`)?.order ?? known.size;
    const mixed = new MixedSegment(texts, new RouteNode(), this.use, isLast, order);

    known.set(key, mixed);
    this.mixedByNode.set(node, known);
    node.mixed.splice(RouteTable.rankMixed(node.mixed, mixed), 0, mixed);
    node.dynamic = true;

    return mixed.next;
  }

  // After every sibling at least as specific, as find-my-way ranks them
  private static rankMixed(siblings: readonly MixedSegment[], mixed: MixedSegment): number {
    let low = 0;
    let high = siblings.length;

    while (low < high) {
      const middle = (low + high) >>> 1;
      const sibling = siblings[middle];

      if (sibling !== undefined && sibling.compareTo(mixed) >= 0) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    return low;
  }

  // An escaped segment is matched in the form the router of platform-node sees
  private matchSegment(
    mixed: MixedSegment,
    path: string,
    position: number,
    end: number,
    count: number,
    escaped: EscapedSegment | null,
  ): number {
    if (escaped !== null) return this.matchEscaped(mixed, escaped, count);

    const found = this.matchMixed(mixed, path, position, end, count);

    for (let index = count; index < found; index++) {
      const length = (this.ends[index] ?? 0) - (this.starts[index] ?? 0);

      if (length > this.maxParamLength) return RouteTable.tooLong;
    }

    return found;
  }

  // "%40" stays apart from the "@" of a route, or middleware of "/at@admin" would be passed
  private matchEscaped(mixed: MixedSegment, escaped: EscapedSegment, count: number): number {
    const { routing, decoded } = escaped;

    // A route of "/:id" serves "/a%40b", so middleware of "/:user@:host" has to run
    if (this.use === TableUse.Middleware) {
      const found = this.matchText(mixed, routing, count, false);

      return found === RouteTable.noMatch ? this.matchText(mixed, decoded, count, true) : found;
    }

    if (!routing.startsWith(mixed.routingLead)) return RouteTable.noMatch;

    return mixed.comparesDecoded
      ? this.matchText(mixed, decoded, count, true)
      : this.matchText(mixed, routing, count, false);
  }

  private matchText(mixed: MixedSegment, text: string, count: number, isDecoded: boolean): number {
    const found = this.matchMixed(mixed, text, 0, text.length, count);

    for (let index = count; index < found; index++) {
      const slice = text.slice(this.starts[index], this.ends[index]);
      const value = isDecoded ? slice : PathDecoder.decodeEscaped(slice);

      if (value.length > this.maxParamLength) return RouteTable.tooLong;

      this.values[index] = value;
      this.ends[index] = RouteTable.decodedValue;
    }

    return found;
  }

  private findEscaped(node: RouteNode, text: string): RouteNode | undefined {
    const child = node.statics.get(PathDecoder.decodeKeepingReserved(text));

    return child === undefined && this.use === TableUse.Middleware
      ? node.statics.get(RoutePattern.encodeText(PathDecoder.decodeEscaped(text)))
      : child;
  }

  private static readEscaped(text: string): EscapedSegment {
    return {
      routing: PathDecoder.decodeKeepingReserved(text),
      decoded: PathDecoder.decodeEscaped(text),
    };
  }

  // Right to left, so earlier params take what is left, as find-my-way does
  private matchMixed(
    mixed: MixedSegment,
    path: string,
    position: number,
    end: number,
    count: number,
  ): number {
    const { texts, allowsEmpty } = mixed;
    const least = allowsEmpty ? 0 : 1;
    const params = texts.length - 1;
    const lead = texts[0] ?? '';
    const tail = texts[params] ?? '';
    const left = position + lead.length;
    let right = end - tail.length;

    if (right < left + least) return RouteTable.noMatch;
    if (lead.length > 0 && !path.startsWith(lead, position)) return RouteTable.noMatch;
    if (tail.length > 0 && !path.startsWith(tail, right)) return RouteTable.noMatch;

    for (let index = params - 1; index >= 1; index--) {
      const separator = texts[index] ?? '';

      const at = allowsEmpty
        ? RouteTable.findSeparator(
            path,
            separator,
            left,
            right,
            index === 1 && separator.length > 1,
          )
        : RouteTable.findFilledSeparator(path, separator, left, right);

      if (at === RouteTable.noMatch) return RouteTable.noMatch;

      this.starts[count + index] = at + separator.length;
      this.ends[count + index] = right;
      right = at;
    }

    this.starts[count] = left;
    this.ends[count] = right;

    return count + params;
  }

  // As in find-my-way: the last one, but the first param takes the least ("a" of "a---" for ":x--:y")
  private static findSeparator(
    path: string,
    separator: string,
    left: number,
    right: number,
    mayOverlap: boolean,
  ): number {
    const last = right - separator.length;
    const at = last < left ? RouteTable.noMatch : path.lastIndexOf(separator, last);

    if (at < left) return RouteTable.noMatch;
    if (!mayOverlap) return at;

    // Only an overlapping one may come earlier, or the next param would hold a separator
    return path.indexOf(separator, Math.max(at - separator.length + 1, left));
  }

  // As in path-to-regexp: text on both sides, and a param holds no separator but may be one
  private static findFilledSeparator(
    path: string,
    separator: string,
    left: number,
    right: number,
  ): number {
    const last = right - separator.length;
    const at = last <= left ? RouteTable.noMatch : path.lastIndexOf(separator, last - 1);

    if (at <= left) return RouteTable.noMatch;

    const isRepeated = last - at > separator.length && path.startsWith(separator, last);

    return isRepeated ? RouteTable.noMatch : at;
  }

  private finish(entry: RouteEntry, path: string, count: number): RouteMatch {
    const { starts, ends, escapes, values } = this;
    const params: RouteParams = Object.create(null);
    const last = count - 1;

    for (let index = 0; index < count; index++) {
      const name = entry.paramNames[index] ?? String(index);
      const end = ends[index] ?? 0;

      if (end === RouteTable.decodedValue) {
        params[name] = values[index] ?? '';
      } else if (entry.endsWithWildcard && index === last) {
        params[name] = RouteTable.splitWildcard(path, starts[index] ?? 0, end);
      } else {
        const value = path.slice(starts[index], end);

        params[name] = escapes[index] === 1 ? PathDecoder.decodeEscaped(value) : value;
      }
    }

    return { handler: entry.handler, params, entry };
  }

  // The wildcard as the only param, straight from the path instead of through the buffers
  private static finishWildcard(entry: RouteEntry, path: string, start: number): RouteMatch {
    const params: RouteParams = Object.create(null);

    params[entry.paramNames[0] ?? ''] = RouteTable.splitWildcard(path, start, path.length);

    return { handler: entry.handler, params, entry };
  }

  // Split before decoding, so an encoded "/" stays inside its segment; a loop beats split().map()
  private static splitWildcard(path: string, start: number, end: number): string[] {
    const pieces: string[] = [];
    let from = start;
    let isEscaped = false;

    for (let index = start; index < end; index++) {
      const code = path.charCodeAt(index);

      if (code === RouteTable.slash) {
        const piece = path.slice(from, index);

        pieces.push(isEscaped ? PathDecoder.decodeEscaped(piece) : piece);
        from = index + 1;
        isEscaped = false;
      } else {
        isEscaped ||= code === RouteTable.percentCode;
      }
    }

    const piece = path.slice(from, end);

    pieces.push(isEscaped ? PathDecoder.decodeEscaped(piece) : piece);

    return pieces;
  }
}
