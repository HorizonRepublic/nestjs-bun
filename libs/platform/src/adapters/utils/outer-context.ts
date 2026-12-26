import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The context the process has started with, without a store of any request.
 *
 * Why: timers, and whatever Bun calls back, keep the context of who has caused them, which may be
 * the handler of another client.
 */
export abstract class OuterContext {
  // Taken when the package loads, as an adapter may be created inside a context
  private static readonly enter: ReturnType<typeof AsyncLocalStorage.snapshot> =
    AsyncLocalStorage.snapshot();

  public static run<Result>(task: () => Result): Result {
    return OuterContext.enter(task);
  }
}
