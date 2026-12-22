import { TableUse } from '../types/router.ts';
import type { RouteNode } from './route-node.ts';

/** Text around params in one segment (":name.:ext"); one more text than params. */
export class MixedSegment {
  // find-my-way only takes such text after a param; platform-node matches the rest on its own
  private static readonly textAfterParam = /^(?:[-.][^*?(]*)?$/;

  /** Whether its texts are compared with the fully decoded segment, as find-my-way does. */
  public readonly comparesDecoded: boolean;

  /** Whether a param may match nothing, which then ends the lookup. */
  public readonly allowsEmpty: boolean;

  public constructor(
    public readonly texts: readonly string[],
    public readonly next: RouteNode,
    use: TableUse,
  ) {
    this.comparesDecoded = texts.slice(1).every((text) => MixedSegment.textAfterParam.test(text));

    this.allowsEmpty = use === TableUse.Routes && this.comparesDecoded;
  }

  /** Above 0 when this one is tried first: longer leading text, then longer final text. */
  public compareTo(other: MixedSegment): number {
    const byLead = MixedSegment.measure(this.texts[0]) - MixedSegment.measure(other.texts[0]);

    if (byLead !== 0) return byLead;

    return MixedSegment.measure(this.texts.at(-1)) - MixedSegment.measure(other.texts.at(-1));
  }

  private static measure(text: string | undefined): number {
    return text?.length ?? 0;
  }
}
