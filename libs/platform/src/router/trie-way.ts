import type { TokenData } from 'path-to-regexp';
import { noop } from 'rxjs';

import type { PathMatch, PathWay } from '../types/router.ts';
import { TableUse } from '../types/router.ts';
import { RoutePath } from './route-path.ts';
import { RouteTable } from './route-table.ts';

/** One way to read the path of a middleware, in a table as the routes have. */
export class TrieWay implements PathWay {
  // Nest checks the method itself, so the table needs only one
  private static readonly method = 'ANY';

  // No limit: a long parameter must not switch a middleware off
  private static readonly maxParamLength = Infinity;

  private readonly table = new RouteTable(TrieWay.maxParamLength, TableUse.Middleware);

  // Ends with "/", which a request must then have too: "/files/" of "/files/{*path}" is not "/files"
  private readonly needsSlash: boolean;

  // Two, where a group between them is left out: "/files//" of "/files/{:id}/{*path}"
  private readonly end: string;

  // The parameter that holds what follows the mount path; longer than the whole path,
  // so none of its parameters has this name
  private readonly subPathName: string;

  public constructor(
    variant: TokenData,
    private readonly isMount: boolean,
  ) {
    const text = variant.tokens.map((token) => (token.type === 'text' ? token.value : token.type));

    this.needsSlash = RoutePath.endsWithSlash(variant);
    this.end = text.join('').endsWith('//') ? '//' : '/';
    this.subPathName = '/'.repeat((variant.originalPath ?? '').length + 1);

    const below = isMount ? RoutePath.appendWildcard([variant], this.subPathName) : [];

    this.table.add([TrieWay.method], [variant, ...below], noop);
  }

  public match(path: string): PathMatch | null {
    const match = this.lookup(path);

    if (match === null || match === RouteTable.paramTooLong) return null;

    const { params } = match;
    const subPath = params[this.subPathName];

    if (this.needsSlash && !TrieWay.keepsSlash(this.end, path, subPath)) return null;

    delete params[this.subPathName];

    return { params, mountEnd: this.isMount ? TrieWay.findEnd(path, subPath) : 0 };
  }

  // What follows "/files/" begins with a "/" of its own: "/files//a" is below it, "/files/a" is not
  private static keepsSlash(
    end: string,
    path: string,
    subPath: string | string[] | undefined,
  ): boolean {
    return subPath === undefined ? path.endsWith(end) : subPath[0] === '';
  }

  // The table leaves out one final "/", but here the first belongs to the path and the second may follow
  private lookup(path: string): ReturnType<RouteTable['lookup']> {
    const match = this.table.lookup(TrieWay.method, path);

    return match === null && this.needsSlash && path.endsWith('//')
      ? this.table.lookup(TrieWay.method, path.slice(0, -1))
      : match;
  }

  // Counted in segments, as the parameters are decoded and the request path is not
  private static findEnd(path: string, subPath: string | string[] | undefined): number {
    let end = path.length;

    for (let left = subPath?.length ?? 0; left > 0; left--) end = path.lastIndexOf('/', end - 1);

    return path.endsWith('/', end) ? end - 1 : end;
  }
}
