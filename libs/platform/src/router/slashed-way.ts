import type { PathMatch, PathWay } from '../types/router.ts';

/** A path that is a wildcard alone, "*path" or "{*path}": it takes the first "/" as an empty item. */
export class SlashedWay implements PathWay {
  public constructor(
    private readonly way: PathWay,
    private readonly name: string,
  ) {}

  public match(path: string): PathMatch | null {
    const match = this.way.match(path);

    if (match !== null) {
      match.params[this.name] = ['', ...[match.params[this.name] ?? ''].flat()];
    }

    return match;
  }
}
