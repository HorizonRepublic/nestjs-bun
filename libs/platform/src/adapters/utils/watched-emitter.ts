import { EventEmitter } from 'node:events';

import type { AnyListener } from '../../types/response.ts';

/**
 * What EventEmitter keeps, still empty: its methods make the list at the first listener.
 *
 * Why: its constructor costs each request more than the rest of our response object.
 */
class EmitterState {
  protected readonly _events = undefined;
  protected readonly _eventsCount = 0;
  protected readonly _maxListeners = undefined;
}

Object.setPrototypeOf(EmitterState.prototype, EventEmitter.prototype);

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the prototype now has its methods
const LazyEmitter = EmitterState as unknown as typeof EventEmitter;

/**
 * An emitter that learns of each new listener.
 *
 * Why: most requests have none, so following the client starts with the first one.
 */
export abstract class WatchedEmitter extends LazyEmitter {
  public override on(event: string | symbol, listener: AnyListener): this {
    super.on(event, listener);
    this.watch(event);

    return this;
  }

  public override once(event: string | symbol, listener: AnyListener): this {
    super.once(event, listener);
    this.watch(event);

    return this;
  }

  public override addListener(event: string | symbol, listener: AnyListener): this {
    return this.on(event, listener);
  }

  public override prependListener(event: string | symbol, listener: AnyListener): this {
    super.prependListener(event, listener);
    this.watch(event);

    return this;
  }

  public override prependOnceListener(event: string | symbol, listener: AnyListener): this {
    super.prependOnceListener(event, listener);
    this.watch(event);

    return this;
  }

  /** Runs after each new listener. */
  protected abstract watch(event: string | symbol): void;
}
