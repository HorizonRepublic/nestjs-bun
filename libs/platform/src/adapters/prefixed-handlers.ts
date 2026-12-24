import type { NotFoundScope } from './not-found-scope.ts';

interface ScopedHandler<Handler> {
  readonly handler: Handler;
  readonly scope: NotFoundScope;
}

/**
 * One handler per application on an adapter, told apart by their global prefixes.
 *
 * Why: several applications may share an adapter, and each has its own exception filters.
 */
export class PrefixedHandlers<Handler> {
  // The longest prefix first, then the latest: what is set again replaces what was there
  private readonly scoped: ScopedHandler<Handler>[] = [];
  private open: Handler | null = null;

  /** Without a scope it takes every path that no other has. */
  public add(handler: Handler, scope: NotFoundScope | null): void {
    if (scope === null) {
      this.open = handler;

      return;
    }

    this.scoped.unshift({ handler, scope });
    this.scoped.sort((one, other) => other.scope.prefix.length - one.scope.prefix.length);
  }

  public get isEmpty(): boolean {
    return this.open === null && this.scoped.length === 0;
  }

  /** Null for a path that is of no application. */
  public find(path: string): Handler | null {
    return this.scoped.find(({ scope }) => scope.covers(path))?.handler ?? this.open;
  }

  /** Also for a path of no application, as an error has to end somewhere. */
  public findAny(path: string): Handler | null {
    return this.find(path) ?? this.scoped[0]?.handler ?? null;
  }
}
