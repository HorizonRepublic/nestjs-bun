import { ForbiddenException } from '@nestjs/common';
import { FORBIDDEN_MESSAGE } from '@nestjs/core/internal';

import { isObservable, lastValueFrom } from 'rxjs';

import type { Guard } from '../types/nest-route.ts';
import type { HttpContext } from './http-context.ts';

/** Asks the guards of a route one after the other. */
export abstract class RouteGuards {
  /** Null once all have let the request in, or a promise of it; throws when one refuses. */
  public static ask(guards: readonly Guard[], context: HttpContext): Promise<void> | null {
    for (const [index, guard] of guards.entries()) {
      const answer = guard.canActivate(context);

      if (answer === false) throw new ForbiddenException(FORBIDDEN_MESSAGE);

      // Only a plain "true" is a yes for certain
      if (answer !== true) return RouteGuards.askLater(guards, context, index, answer);
    }

    return null;
  }

  private static async askLater(
    guards: readonly Guard[],
    context: HttpContext,
    index: number,
    answer: unknown,
  ): Promise<void> {
    if (!(await RouteGuards.settle(answer))) throw new ForbiddenException(FORBIDDEN_MESSAGE);

    for (const guard of guards.slice(index + 1)) {
      // oxlint-disable-next-line no-await-in-loop -- a guard may count on those before it
      if (!(await RouteGuards.settle(guard.canActivate(context)))) {
        throw new ForbiddenException(FORBIDDEN_MESSAGE);
      }
    }
  }

  // An Observable that ends without a value refuses
  private static async settle(answer: unknown): Promise<unknown> {
    const value = await answer;

    return isObservable(value) ? lastValueFrom(value, { defaultValue: false }) : value;
  }
}
