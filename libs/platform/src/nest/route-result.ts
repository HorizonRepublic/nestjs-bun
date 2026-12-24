import { StreamableFile } from '@nestjs/common';

import { isObservable } from 'rxjs';

import type { RoutePlan } from '../types/nest-route.ts';

/** Tells what a handler returned, as streams are sent another way. */
export abstract class RouteResult {
  private static isPlain(value: unknown): boolean {
    if (typeof value !== 'object' || value === null) return true;

    const prototype: unknown = Object.getPrototypeOf(value);

    return (
      (prototype === Object.prototype || prototype === Array.prototype) &&
      !(Symbol.asyncIterator in value) &&
      !('subscribe' in value)
    );
  }

  /** Whether it comes in parts or later, or holds a file that has to be closed. */
  public static isStream(value: unknown, { isStreamingBody }: RoutePlan): boolean {
    if (RouteResult.isPlain(value)) return false;

    return value instanceof StreamableFile || isStreamingBody(value) || isObservable(value);
  }
}
