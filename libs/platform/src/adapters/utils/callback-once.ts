import { Logger } from '@nestjs/common';

import { FailedCallbackError } from '../../errors/failed-callback.error.ts';
import type { Callback } from '../../types/callback.ts';

/** Functions of an application that answer through a callback, but may throw or be async as well. */
export abstract class CallbackOnce {
  private static readonly logger = new Logger(CallbackOnce.name);

  /** Takes the first answer; an error thrown or rejected counts as one, and later ones are logged. */
  public static run<Value, Argument>(
    ask: (argument: Argument, callback: Callback<Value>) => unknown,
    argument: Argument,
    done: Callback<Value>,
  ): void {
    let isDone = false;

    const answer: Callback<Value> = (error, value) => {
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

    try {
      const result = ask(argument, answer);

      // Typed as returning nothing, but an async one would reject with nobody to see it
      if (result !== undefined) void CallbackOnce.watch(result, answer);
    } catch (error) {
      answer(CallbackOnce.toError(error));
    }
  }

  private static async watch<Value>(result: unknown, answer: Callback<Value>): Promise<void> {
    try {
      await result;
    } catch (error) {
      answer(CallbackOnce.toError(error));
    }
  }

  private static toError(error: unknown): Error {
    return error instanceof Error ? error : new FailedCallbackError();
  }
}
