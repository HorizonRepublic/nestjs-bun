import { Logger } from '@nestjs/common';

import { CorsCallbackError } from '../errors/cors-callback.error.ts';
import type { CorsCallback } from '../types/cors.ts';

/** Functions of an application that answer through a callback, but may be async as well. */
export abstract class CallbackOnce {
  private static readonly logger = new Logger(CallbackOnce.name);

  /** Takes the first answer; a rejection counts as one, and later errors are logged. */
  public static run<Value, Argument>(
    ask: (argument: Argument, callback: CorsCallback<Value>) => unknown,
    argument: Argument,
    done: CorsCallback<Value>,
  ): void {
    let isDone = false;

    const answer: CorsCallback<Value> = (error, value) => {
      if (isDone) {
        if (error) CallbackOnce.logger.error(error);

        return;
      }

      isDone = true;

      // In a callback of the application nothing would catch it, and the process would end
      try {
        done(error, value);
      } catch (failure) {
        done(CallbackOnce.toError(failure));
      }
    };

    const result = ask(argument, answer);

    // Typed as returning nothing, but an async one would reject with nobody to see it
    if (result !== undefined) void CallbackOnce.watch(result, answer);
  }

  private static async watch<Value>(result: unknown, answer: CorsCallback<Value>): Promise<void> {
    try {
      await result;
    } catch (error) {
      answer(CallbackOnce.toError(error));
    }
  }

  private static toError(error: unknown): Error {
    return error instanceof Error ? error : new CorsCallbackError();
  }
}
