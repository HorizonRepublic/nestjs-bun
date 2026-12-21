import type { RouteNode } from './route-node.ts';

/** Text around params in one segment (":name.:ext"); one more text than params. */
export class MixedSegment {
  public constructor(
    public readonly texts: readonly string[],
    public readonly next: RouteNode,
  ) {}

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
