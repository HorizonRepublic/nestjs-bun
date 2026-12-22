import type { Token, TokenData } from 'path-to-regexp';

import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { RouteStep } from '../types/router.ts';
import { RouteStepKind } from '../types/router.ts';
import { RoutePath } from './route-path.ts';

/** A group-free route path taken apart into the steps the route trie holds. */
export class RoutePattern {
  private static readonly separator = '/';
  private static readonly percent = '%';
  private static readonly encodedPercent = '%25';

  /** The whole path when no part of it varies, else null. */
  public readonly staticPath: string | null;
  public readonly endsWithWildcard: boolean;
  public readonly hasMixedSegment: boolean;

  private constructor(
    public readonly steps: readonly RouteStep[],
    public readonly paramNames: readonly string[],
  ) {
    this.endsWithWildcard = steps.at(-1)?.kind === RouteStepKind.Wildcard;
    this.hasMixedSegment = steps.some(({ kind }) => kind === RouteStepKind.Mixed);
    this.staticPath = RoutePattern.joinStatic(steps);
  }

  /** Throws UnsupportedFeatureError for a path only path-to-regexp can match. */
  public static compile(variant: TokenData): RoutePattern {
    const segments = RoutePath.toSegments(variant);
    const isRoot = segments.length === 1 && segments[0]?.length === 0;

    const steps = segments.map((segment, index) =>
      RoutePattern.readStep(segment, index === segments.length - 1, variant),
    );

    const paramNames = variant.tokens.flatMap((token) =>
      token.type === 'param' || token.type === 'wildcard' ? [token.name] : [],
    );

    return new RoutePattern(isRoot ? [] : steps, paramNames);
  }

  /** Whether some request path may match both; false only when that is certain. */
  public mayOverlap(other: RoutePattern): boolean {
    for (const [index, own] of this.steps.entries()) {
      const theirs = other.steps[index];

      if (theirs === undefined) return false;

      // A wildcard takes whatever the other has from here on
      if (own.kind === RouteStepKind.Wildcard || theirs.kind === RouteStepKind.Wildcard) {
        return true;
      }

      if (RoutePattern.areDifferentTexts(own, theirs)) return false;
    }

    return this.steps.length === other.steps.length;
  }

  /** Text as the table holds it: a "%" arrives as "%25", which lookup() keeps undecoded. */
  public static encodeText(text: string): string {
    return text.replaceAll(RoutePattern.percent, RoutePattern.encodedPercent);
  }

  private static areDifferentTexts(own: RouteStep, theirs: RouteStep): boolean {
    return (
      own.kind === RouteStepKind.Text &&
      theirs.kind === RouteStepKind.Text &&
      own.text !== theirs.text
    );
  }

  private static readStep(segment: Token[], isLast: boolean, variant: TokenData): RouteStep {
    const [first] = segment;

    // An empty segment ("/a//b") is static text: it matches an empty segment only
    if (first === undefined) return { kind: RouteStepKind.Text, text: '' };

    if (segment.length === 1) {
      if (first.type === 'param') return { kind: RouteStepKind.Param };
      if (first.type === 'wildcard' && isLast) return { kind: RouteStepKind.Wildcard };

      if (first.type === 'text') {
        return { kind: RouteStepKind.Text, text: RoutePattern.encodeText(first.value) };
      }
    }

    return { kind: RouteStepKind.Mixed, texts: RoutePattern.readTexts(segment, variant) };
  }

  // Text around params; a wildcard or two adjacent params would need path-to-regexp
  private static readTexts(segment: Token[], variant: TokenData): string[] {
    const texts: string[] = [];
    let text = '';
    let previousWasParam = false;

    for (const token of segment) {
      if (token.type === 'text') {
        text += token.value;
        previousWasParam = false;
      } else if (token.type === 'param' && !previousWasParam) {
        texts.push(text);
        text = '';
        previousWasParam = true;
      } else {
        throw new UnsupportedFeatureError(`Route path "${variant.originalPath ?? ''}"`);
      }
    }

    texts.push(text);

    return texts;
  }

  private static joinStatic(steps: readonly RouteStep[]): string | null {
    const texts: string[] = [];

    for (const step of steps) {
      if (step.kind !== RouteStepKind.Text) return null;

      texts.push(step.text);
    }

    return `${RoutePattern.separator}${texts.join(RoutePattern.separator)}`;
  }
}
