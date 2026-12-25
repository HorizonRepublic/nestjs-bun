import { TableUse } from '../types/router.ts';
import type { RouteNode } from './route-node.ts';
import { RoutePattern } from './route-pattern.ts';

/** Text around params in one segment (":name.:ext"); one more text than params. */
export class MixedSegment {
  // find-my-way only takes such text after a param; platform-node matches the rest on its own
  private static readonly textAfterParam = /^(?:[-.][^*?(]*)?$/;

  /** Whether its texts are compared with the fully decoded segment, as find-my-way does. */
  public readonly comparesDecoded: boolean;

  /** The leading text as a request path has it: a "%" of a route arrives as "%25". */
  public readonly routingLead: string;

  /** Whether a param may match nothing, which then ends the lookup. */
  public readonly allowsEmpty: boolean;

  public constructor(
    public readonly texts: readonly string[],
    public readonly next: RouteNode,
    use: TableUse,
  ) {
    this.comparesDecoded = texts.slice(1).every((text) => MixedSegment.textAfterParam.test(text));

    this.routingLead = RoutePattern.encodeText(texts[0] ?? '');
    this.allowsEmpty = use === TableUse.Routes && this.comparesDecoded;
  }

  // A param alone behind the leading text takes the whole rest, and hides whatever comes later
  private get takesRest(): boolean {
    return this.texts.length === 2 && this.texts[1] === '';
  }

  /**
   * Above 0 when this one is tried first. NodeAdapter asks its tree before the paths that match on
   * their own; there it goes by longer leading text, more than one param, longer final text.
   */
  public compareTo(other: MixedSegment): number {
    if (this.comparesDecoded !== other.comparesDecoded) return this.comparesDecoded ? 1 : -1;
    const byLead = MixedSegment.measure(this.texts[0]) - MixedSegment.measure(other.texts[0]);

    if (byLead !== 0) return byLead;
    if (this.takesRest !== other.takesRest) return this.takesRest ? -1 : 1;

    return MixedSegment.measure(this.texts.at(-1)) - MixedSegment.measure(other.texts.at(-1));
  }

  private static measure(text: string | undefined): number {
    return text?.length ?? 0;
  }
}
